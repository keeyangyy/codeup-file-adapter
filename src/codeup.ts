export type Input = {repository_id:string, file_path:string, ref:string}
export type Repository = {organizationId:string, repositoryId:string, apiBase:string}
export const limit = 1024 * 1024
export class FileError extends Error {}
function fail(code:string):never { throw new FileError(code) }

export function normalizeApiBase(value:string) {
  if (typeof value!=='string' || !value || value.length>512) fail('INVALID_API_BASE')
  let url: URL
  try { url=new URL(value) } catch { fail('INVALID_API_BASE') }
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash)
    fail('INVALID_API_BASE')
  return url.toString().replace(/\/+$/,'')
}

export function fileUrl({repository_id,file_path,ref}:Input, repository:Repository) {
  if (repository_id !== repository.repositoryId) fail('REPOSITORY_NOT_ALLOWED')
  if (file_path.length > 4096 || /[\\\x00-\x1f\x7f]|%[a-f\d]{2}/i.test(file_path)
      || /^[a-z]:/i.test(file_path) || file_path.split('/').some(s=>!s||s==='.'||s==='..'))
    fail('INVALID_PATH')
  if (!ref.trim() || ref.length>512 || /[\x00-\x1f]/.test(ref)) fail('INVALID_REF')
  const base = `${normalizeApiBase(repository.apiBase)}/organizations/${encodeURIComponent(repository.organizationId)}/repositories/${encodeURIComponent(repository.repositoryId)}/files/`
  return base + encodeURIComponent(file_path) + '?' + new URLSearchParams({ref})
}

export function decode(file:any) {
  if (!file || typeof file.content !== 'string' || !/^\d+$/.test(String(file.size)))
    fail('UPSTREAM_INVALID_RESPONSE')
  if (+file.size>limit) fail('FILE_TOO_LARGE')
  let bytes:Uint8Array
  if (file.encoding==='base64') {
    const s=file.content.replace(/[\r\n]/g,'')
    if(s.length>4*Math.ceil(limit/3)) fail('FILE_TOO_LARGE')
    try {
      const raw=atob(s)
      if(btoa(raw)!==s) fail('INVALID_BASE64')
      bytes=Uint8Array.from(raw,c=>c.charCodeAt(0))
    } catch { fail('INVALID_BASE64') }
  } else if(file.encoding==='text') {
    if (/[\uD800-\uDFFF]/u.test(file.content)) fail('UNSUPPORTED_ENCODING')
    bytes=new TextEncoder().encode(file.content)
  } else fail('UNSUPPORTED_ENCODING')
  if(bytes.length>limit) fail('FILE_TOO_LARGE')
  if(bytes.length!==Number(file.size)) fail('SIZE_MISMATCH')
  let source:string
  try { source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes) }
  catch { fail('UNSUPPORTED_ENCODING') }
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(source)) fail('UNSUPPORTED_ENCODING')
  return source
}

async function boundedJson(response:Response) {
  const reader=response.body?.getReader()
  if(!reader) fail('UPSTREAM_INVALID_RESPONSE')
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let json='', total=0
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if(done) break
      total+=value.byteLength
      if(total>6*limit+65536) { await reader.cancel(); fail('FILE_TOO_LARGE') }
      json+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(json+decoder.decode())
  } catch(e) {
    if(e instanceof FileError) throw e
    fail('UPSTREAM_INVALID_RESPONSE')
  }
}

export async function readFile(input:Input, pat:string, repository:Repository, send:typeof fetch=fetch) {
  const url=fileUrl(input,repository)
  if(!pat) fail('UPSTREAM_AUTH_FAILED')
  const signal=AbortSignal.timeout(15000)
  try {
    const response=await send(url,{signal,redirect:'manual',cache:'no-store',
      headers:{'x-yunxiao-token':pat,Accept:'application/json'}})
    if(response.status===401) fail('UPSTREAM_AUTH_FAILED')
    if(response.status===403) fail('PERMISSION_DENIED')
    if(response.status===413) fail('FILE_TOO_LARGE')
    if(response.status===429) fail('RATE_LIMITED')
    if(!response.ok) {
      if(response.status===404 || response.status===400) {
        const err=await boundedJson(response).catch(()=>null)
        const code=String(err?.errorCode??err?.code??'').replace(/[^a-z]/gi,'').toLowerCase()
        if(/repositorynotfound$/.test(code)) fail('REPOSITORY_NOT_FOUND')
        if(/filenotfound$/.test(code)) fail('FILE_NOT_FOUND')
        if(/(branch|ref)notfound$/.test(code)) fail('REF_NOT_FOUND')
        if(response.status===404) fail('RESOURCE_NOT_FOUND')
      }
      fail('UPSTREAM_HTTP_'+response.status)
    }
    return decode(await boundedJson(response))
  } catch(e) {
    if(signal.aborted) fail('UPSTREAM_TIMEOUT')
    if(e instanceof FileError) throw e
    fail('UPSTREAM_UNAVAILABLE')
  }
}

export function textResult(text:string) {
  return {content:[{type:'text' as const,text}]}
}
