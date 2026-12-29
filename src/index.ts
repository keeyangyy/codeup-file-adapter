import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import { authorize,type Env } from './auth.ts'
import { normalizeApiBase } from './codeup.ts'
import { handler } from './server.ts'

export default {
  async fetch(req:Request,env:Env,ctx:ExecutionContext) {
    const url=new URL(req.url)
    if(url.origin!==env.ORIGIN || !env.CODEUP_PAT || !env.CODEUP_API_BASE || !env.GITHUB_CLIENT_SECRET ||
      !env.GITHUB_CLIENT_ID || !/^\d+$/.test(env.ALLOWED_GITHUB_USER_ID) ||
      !/^[a-zA-Z0-9_-]+$/.test(env.CODEUP_ORGANIZATION_ID??'') || !/^\d+$/.test(env.CODEUP_REPOSITORY_ID??''))
      return new Response('Not configured',{status:503})
    let apiBase:string
    try { apiBase=normalizeApiBase(env.CODEUP_API_BASE) } catch { return new Response('Not configured',{status:503}) }
    const provider=new OAuthProvider<Env>({
      apiRoute:'/mcp', authorizeEndpoint:'/authorize', tokenEndpoint:'/oauth/token',
      clientRegistrationEndpoint:'/oauth/register',
      scopesSupported:['files:read','offline_access'],requiredScopes:['files:read'],
      resourceMetadata:{resource:env.ORIGIN+'/mcp',authorization_servers:[env.ORIGIN]},
      defaultHandler:{async fetch(request,bindings){
        try {return await authorize(request,bindings)}
        catch {return new Response('Authorization failed',{status:400})}
      }},
      apiHandler:{async fetch(request,bindings,context) {
        if(new URL(request.url).pathname!=='/mcp' ||
          (context.props as {userId?:string}|undefined)?.userId!==bindings.ALLOWED_GITHUB_USER_ID)
          return new Response('Forbidden',{status:403})
        return handler(bindings.CODEUP_PAT,{organizationId:bindings.CODEUP_ORGANIZATION_ID,
          repositoryId:bindings.CODEUP_REPOSITORY_ID,apiBase})(request,bindings,context)
      }}
    })
    try {
      const res=await provider.fetch(req,env,ctx)
      const headers=new Headers(res.headers)
      headers.set('Cache-Control','no-store')
      return new Response(res.body,{status:res.status,headers})
    } catch {return new Response('Service unavailable',{status:503})}
  }
}
