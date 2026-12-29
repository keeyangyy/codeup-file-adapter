import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'
export interface Env {
  ORIGIN:string
  GITHUB_CLIENT_ID:string
  GITHUB_CLIENT_SECRET:string
  ALLOWED_GITHUB_USER_ID:string
  CODEUP_PAT:string
  CODEUP_API_BASE:string
  CODEUP_ORGANIZATION_ID:string
  CODEUP_REPOSITORY_ID:string
  OAUTH_KV:KVNamespace
  OAUTH_PROVIDER:OAuthHelpers
}

const denied=()=>new Response('Authorization denied',{status:403})
const escapeHtml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const base64url=(b:Uint8Array)=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
async function digest(s:string) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))))
}
// The OAuth provider checks registration and PKCE. Restrict transport separately.
export function permittedRedirect(value:string) {
  if(!/^https?:\/\//.test(value) || /[\s\\#]/.test(value)) return false
  try {
    const url=new URL(value)
    const authority=value.split(/[/?]/)[2]
    if(!authority || authority.includes('@') || url.username || url.password) return false
    const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    if(!loopback && !/^[a-z0-9.-]+$/i.test(url.hostname)) return false
    return url.protocol==='https:' || (url.protocol==='http:' && loopback)
  } catch {return false}
}

export async function authorize(req:Request,env:Env) {
  const u=new URL(req.url)
  const local=env.ORIGIN==='http://127.0.0.1:8787'
  const name=local?'adapter_dev':'__Host-adapter'
  const cookie='; Path=/; HttpOnly; SameSite=Lax'+(local?'':'; Secure')
  const callback=env.ORIGIN+'/callback'
  const oauth=env.OAUTH_PROVIDER
  if(u.pathname==='/authorize') {
    const request=await oauth.parseAuthRequest(new Request(req.url))
    const redirect=u.searchParams.get('redirect_uri')??''
    if(!permittedRedirect(redirect) || u.searchParams.getAll('redirect_uri').length!==1 ||
      u.searchParams.get('code_challenge_method')!=='S256' || !u.searchParams.get('code_challenge') ||
      !request.scope.includes('files:read') || u.search.length>2800) return denied()
    const client=await oauth.lookupClient(request.clientId)
    if(!client || !client.redirectUris.includes(redirect)) return denied()
    if(req.method==='GET') {
      return new Response(`<!doctype html><meta charset="utf-8"><title>Codeup File Adapter</title>
      <h1>授权读取仓库文件</h1>
      <p>请核对接收授权的地址。只批准你刚刚在可信软件中发起的请求。</p>
      <p>接收方：<strong><bdi>${escapeHtml(new URL(redirect).origin)}</bdi></strong></p>
      <p>客户端自报名称（未经验证）：<bdi>${escapeHtml(client.clientName || '未提供')}</bdi></p>
      <p>客户端 ID：${escapeHtml(u.searchParams.get('client_id')??'')}</p>
      <p>回调地址：<bdi>${escapeHtml(redirect)}</bdi></p><p>允许读取指定仓库的任意分支、标签及历史版本文件。</p>
      <p>客户端可能保留访问权限，直至授权过期或撤销。</p>
      <form method="post"><button name="choice" value="yes">同意并用 GitHub 验证</button>
      <button name="choice" value="no">拒绝</button></form>`,{headers:{
        // no-referrer makes Chromium send Origin: null on the consent form POST.
        'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'origin',
        // Chromium also checks the final redirect of the consent form.
        'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://github.com "+new URL(redirect).origin
      }})
    }
    if(req.method!=='POST'||req.headers.get('Origin')!==env.ORIGIN||
      (await req.formData()).get('choice')!=='yes') return denied()
    const verifier=base64url(crypto.getRandomValues(new Uint8Array(32)))
    const data=verifier+'.'+Date.now()+'.'+u.search.replaceAll(';','%3B')
    const params=new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:callback,
      state:await digest(data),code_challenge:await digest(verifier),code_challenge_method:'S256',scope:''})
    return new Response(null,{status:303,headers:{
      Location:'https://github.com/login/oauth/authorize?'+params,
      'Set-Cookie':name+'='+data+cookie+'; Max-Age=600','Referrer-Policy':'no-referrer'}})
  }
  if(u.pathname!=='/callback'||req.method!=='GET') return new Response('Not found',{status:404})
  const data=req.headers.get('Cookie')?.split(/;\s*/).find(v=>v.startsWith(name+'='))?.slice(name.length+1)
  const code=u.searchParams.get('code')
  if(!data||!code||await digest(data)!==u.searchParams.get('state')) return denied()
  const parts=/^([\w-]{43})\.(\d+)\.(\?.+)$/.exec(data)
  if(!parts||Math.abs(Date.now()-Number(parts[2]))>600000) return denied()
  const request=await oauth.parseAuthRequest(new Request(env.ORIGIN+'/authorize'+parts[3]))
  // workerd supports manual and follow. Reject redirects via response.ok.
  const response=await fetch('https://github.com/login/oauth/access_token',{
    method:'POST',redirect:'manual',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,
      code,redirect_uri:callback,code_verifier:parts[1]})})
  if(!response.ok) return denied()
  const {access_token}=await response.json<{access_token?:string}>()
  if(!access_token) return denied()
  const user=await fetch('https://api.github.com/user',{redirect:'manual',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+access_token,'User-Agent':'codeup-file-adapter'}})
  if(!user.ok) return denied()
  const {id}=await user.json<{id:number}>()
  if(!Number.isSafeInteger(id)||String(id)!==env.ALLOWED_GITHUB_USER_ID) return denied()
  const userId=String(id)
  const {redirectTo}=await oauth.completeAuthorization({request,userId,metadata:{},
    scope:request.scope.filter(s=>s==='files:read'||s==='offline_access'),props:{userId}})
  return new Response(null,{status:303,headers:{Location:redirectTo,'Set-Cookie':name+'='+cookie+'; Max-Age=0','Referrer-Policy':'no-referrer'}})
}
