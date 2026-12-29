import {createServer} from 'node:http'
import {randomBytes,createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

const origin='http://127.0.0.1:8787'
const redirect_uri='http://127.0.0.1:6274/oauth/callback'
const resource=origin+'/mcp'
const state=randomBytes(32).toString('base64url')
const code_verifier=randomBytes(32).toString('base64url')
const code_challenge=createHash('sha256').update(code_verifier).digest('base64url')
const registration=await fetch(origin+'/oauth/register',{method:'POST',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({
    client_name:'Local verification',redirect_uris:[redirect_uri],token_endpoint_auth_method:'none'
  })})
if(!registration.ok) throw Error('Registration failed')
const {client_id}=await registration.json()
const params=new URLSearchParams({client_id,redirect_uri,resource,state,code_challenge,
  code_challenge_method:'S256',response_type:'code',scope:'files:read'})
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  const u=new URL(req.url!,'http://127.0.0.1:6274')
  if(req.headers.host!=='127.0.0.1:6274'||req.method!=='GET') return res.writeHead(403).end()
  if(u.pathname==='/start') return res.writeHead(302,{Location:origin+'/authorize?'+params}).end()
  const code=u.searchParams.get('code')
  if(u.pathname!=='/oauth/callback'||!code||u.searchParams.get('state')!==state)
    return res.writeHead(400).end()
  server.close()
  const token=await fetch(origin+'/oauth/token',{method:'POST',redirect:'error',
    body:new URLSearchParams({client_id,redirect_uri,resource,code_verifier,code,grant_type:'authorization_code'})})
  if(!token.ok) return res.writeHead(400).end('Token exchange failed')
  const {access_token}=await token.json()
  if(!access_token) return res.writeHead(400).end('Missing token')
  res.end('Authorized. You may close this tab.')
  res.on('finish',()=>{
    const {vars}=JSON.parse(readFileSync('wrangler.local.jsonc','utf8'))
    const test=spawnSync(process.execPath,['--test','tests/live.test.ts'],{stdio:'inherit',
      env:{...process.env,CODEUP_ORGANIZATION_ID:vars.CODEUP_ORGANIZATION_ID,
        CODEUP_REPOSITORY_ID:vars.CODEUP_REPOSITORY_ID,CODEUP_API_BASE:vars.CODEUP_API_BASE,MCP_URL:resource,MCP_ACCESS_TOKEN:access_token}})
    process.exitCode=test.status??1
  })
})
server.listen(6274,'127.0.0.1')
setTimeout(()=>server.close(),600000).unref()
