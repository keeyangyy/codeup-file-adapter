import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from '../src/codeup.ts'

const url=new URL(process.env.MCP_URL??'http://127.0.0.1:8787/mcp')
assert.ok(url.href==='http://127.0.0.1:8787/mcp'||/^https:\/\/codeup-file-adapter\.[a-z0-9-]+\.workers\.dev\/mcp$/.test(url.href))
test('anonymous MCP blocked, discovery enabled',async()=>{
  const res=await fetch(url,{method:'POST',redirect:'error',body:'{}',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'}})
  assert.equal(res.status,401)
  const metadata=res.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1]
  assert.ok(metadata)
  assert.equal(new URL(metadata).origin,url.origin)
  const resource=await (await fetch(metadata)).json()
  assert.equal(resource.resource,url.href)
  assert.deepEqual(resource.authorization_servers,[url.origin])
  const issuer=await (await fetch(url.origin+'/.well-known/oauth-authorization-server')).json()
  assert.ok(issuer.registration_endpoint&&issuer.code_challenge_methods_supported.includes('S256'))
})
test('local OAuth registration, consent and callback guards',async t=>{
  if(url.hostname!=='127.0.0.1') return t.skip()
  const redirect_uri='http://localhost:6274/oauth/callback'
  const registration=await fetch(url.origin+'/oauth/register',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({
      client_name:'Local test',redirect_uris:[redirect_uri],token_endpoint_auth_method:'none'
    })})
  assert.ok(registration.ok)
  const {client_id}=await registration.json()
  const params=new URLSearchParams({client_id,redirect_uri,response_type:'code',scope:'files:read',
    state:crypto.randomUUID(),code_challenge:'a'.repeat(43),code_challenge_method:'S256',resource:url.href})
  const auth=()=>url.origin+'/authorize?'+params
  assert.equal((await fetch(auth())).status,200)
  for(const [Origin,choice] of [[url.origin,'no'],['https://example.org','yes']]){
    const r=await fetch(auth(),{method:'POST',headers:{Origin},body:new URLSearchParams({choice}),redirect:'manual'})
    assert.equal(r.status,403)
  }
  const grant=await fetch(auth(),{method:'POST',headers:{Origin:url.origin},
    body:new URLSearchParams({choice:'yes'}),redirect:'manual'})
  assert.equal(grant.status,303)
  assert.equal(new URL(grant.headers.get('location')!).origin,'https://github.com')
  const cookie=grant.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await fetch(url.origin+'/callback?state=wrong&code=test',{headers:{cookie}})).status,403)
  params.delete('code_challenge')
  assert.ok([400,403].includes((await fetch(auth(),{redirect:'manual'})).status))
})
test('authenticated MCP vs direct API',async()=>{
  const token=process.env.MCP_ACCESS_TOKEN,pat=process.env.CODEUP_PAT
  const organizationId=process.env.CODEUP_ORGANIZATION_ID,repositoryId=process.env.CODEUP_REPOSITORY_ID
  const apiBase=process.env.CODEUP_API_BASE
  assert.ok(token&&pat&&organizationId&&repositoryId&&apiBase,'Missing test credentials or repository configuration')
  const client=new Client({name:'live-verifier',version:'1'})
  const transport=new StreamableHTTPClientTransport(url,{requestInit:{redirect:'error',headers:{Authorization:'Bearer '+token}}})
  try {
    await client.connect(transport)
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read_file'])
    for(const file_path of ['README.md','__missing__/not-found.m']) {
      const input={file_path,repository_id:repositoryId,ref:process.env.TEST_REF??'master'}
      const result=await client.callTool({name:'read_file',arguments:input})
      const item=(result.content as {type:string,text:string}[])[0]
      if(file_path.startsWith('__missing__')) {
        assert.ok(result.isError&&/^(RESOURCE|FILE)_NOT_FOUND$/.test(item.text))
        continue
      }
      assert.ok(!result.isError&&item.type==='text')
      const source=await readFile(input,pat,{organizationId,repositoryId,apiBase})
      assert.ok(source.length>0&&source===item.text,'Body mismatch')
      console.log(file_path,Buffer.byteLength(source),createHash('sha256').update(source).digest('hex'))
    }
  } finally {await client.close()}
})
