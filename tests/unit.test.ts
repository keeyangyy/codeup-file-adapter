import test from 'node:test'
import assert from 'node:assert/strict'
import {fileUrl,decode,readFile,limit,textResult} from '../src/codeup.ts'
import {authorize,permittedRedirect} from '../src/auth.ts'
const repository={organizationId:'example-org',repositoryId:'12345'}
const input={repository_id:'12345',file_path:'+pkg/Example.m',ref:'master'}
const raw='\ufeffclassdef Example\r\n% 中文 🧪\nend\n'
const blob=(s:string)=>({content:Buffer.from(s).toString('base64'),size:String(Buffer.byteLength(s)),encoding:'base64'})
test('path encoded once, ref isolated',()=>{
  assert.ok(fileUrl(input,repository).endsWith('/files/%2Bpkg%2FExample.m?ref=master'))
  const url=new URL(fileUrl({...input,file_path:'中文 a.m',ref:'feature/a&b'},repository))
  assert.equal(url.searchParams.get('ref'),'feature/a&b')
  assert.equal(decodeURIComponent(url.pathname.split('/').pop()!),'中文 a.m')
})
test('deny other repositories',()=>assert.throws(()=>fileUrl({...input,repository_id:'1'},repository),/NOT_ALLOWED/))
for(const file_path of ['','/root','..','a/../b','%2e%2e/a','a//b','C:/temp','a\\b','a\x00b'])
  test('deny '+JSON.stringify(file_path),()=>assert.throws(()=>fileUrl({...input,file_path},repository),/INVALID_PATH/))
for(const s of ['',raw,'x'.repeat(limit)]) test('roundtrip bytes '+s.length,()=>{
  assert.equal(decode(blob(s)),s)
  assert.equal(decode({encoding:'text',content:s,size:Buffer.byteLength(s)}),s)
})
for(const [data,error] of [
  [blob('x'.repeat(limit+1)),'FILE_TOO_LARGE'],[blob('x\0'),'UNSUPPORTED_ENCODING'],
  [{...blob('x'),content:'/w=='},'UNSUPPORTED_ENCODING'],[{...blob('x'),content:'!!'},'INVALID_BASE64'],
  [{...blob('x'),size:5},'SIZE_MISMATCH'],[{},'UPSTREAM_INVALID_RESPONSE']
] as const) test(error+JSON.stringify(data).length,()=>assert.throws(()=>decode(data),new RegExp(error)))
test('OpenAPI request and source fidelity',async()=>{
  const result=await readFile(input,'fixture',repository,async(url,init)=>{
    assert.equal(new Headers(init?.headers).get('x-yunxiao-token'),'fixture')
    assert.equal(init?.redirect,'manual')
    assert.equal(url,fileUrl(input,repository))
    return Response.json(blob(raw))
  })
  assert.deepEqual(textResult(result),{content:[{type:'text',text:raw}]})
})
for(const [status,code,error] of [[401,'','UPSTREAM_AUTH_FAILED'],[403,'','PERMISSION_DENIED'],
  [404,'','RESOURCE_NOT_FOUND'],[404,'FileNotFound','FILE_NOT_FOUND'],[404,'BranchNotFound','REF_NOT_FOUND'],
  [404,'RepositoryNotFound','REPOSITORY_NOT_FOUND'],[429,'','RATE_LIMITED']] as const)
  test(error,async()=>assert.rejects(readFile(input,'fixture',repository,async()=>Response.json({code},{status})),new RegExp(error)))
test('callback host and local isolation',()=>{
  assert.ok(permittedRedirect('https://chatgpt.com/connector/oauth/abc',false))
  assert.ok(!permittedRedirect('https://chatgpt.com.evil.invalid/connector/oauth/abc',false))
  assert.ok(!permittedRedirect('http://localhost:6274/oauth/callback',false))
})
test('missing state rejected before any external call',async()=>{
  const origin='https://worker.example'
  assert.equal((await authorize(new Request(origin+'/callback?code=foo'),{ORIGIN:origin} as any)).status,403)
})
test('expired OAuth state rejected',async()=>{
  const origin='https://worker.example'
  const data='a'.repeat(43)+'.'+(Date.now()-601000)+'.?client_id=test'
  const state=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))).toString('base64url')
  const response=await authorize(new Request(origin+'/callback?code=test&state='+state,{
    headers:{Cookie:'__Host-adapter='+data}}),{ORIGIN:origin} as any)
  assert.equal(response.status,403)
})
test('GitHub identity outside allowlist is rejected',async()=>{
  const origin='https://worker.example'
  const data='a'.repeat(43)+'.'+Date.now()+'.?client_id=test'
  const state=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))).toString('base64url')
  const originalFetch=globalThis.fetch
  let completed=false
  globalThis.fetch=async(input)=>String(input).includes('access_token')
    ? Response.json({access_token:'fixture'}) : Response.json({id:2})
  try {
    const response=await authorize(new Request(origin+'/callback?code=test&state='+state,{
      headers:{Cookie:'__Host-adapter='+data}}),{
      ORIGIN:origin,GITHUB_CLIENT_ID:'fixture',GITHUB_CLIENT_SECRET:'fixture',ALLOWED_GITHUB_USER_ID:'1',
      OAUTH_PROVIDER:{parseAuthRequest:async()=>({scope:['files:read']}),completeAuthorization:async()=>{completed=true}}
    } as any)
    assert.equal(response.status,403)
    assert.equal(completed,false)
  } finally {globalThis.fetch=originalFetch}
})
