import { createMcpHandler } from 'agents/mcp/server'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { FileError, readFile, textResult, type Input, type Repository } from './codeup.ts'

export function createServer(load:(input:Input)=>Promise<string>) {
  const server=new McpServer({name:'codeup-file-adapter',version:'0.1.0'})
  server.registerTool('read_file',{
    description:'Read a complete UTF-8 file from the configured repository. Supply an unencoded relative path.',
    inputSchema:{repository_id:z.string(),file_path:z.string(),ref:z.string()},
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}
  },async input=>{
    try { return textResult(await load(input)) }
    catch(e) { return {...textResult(e instanceof FileError?e.message:'READ_FAILED'),isError:true} }
  })
  return server
}

export function handler(pat:string, repository:Repository) {
  return createMcpHandler(()=>createServer(input=>readFile(input,pat,repository)),{route:'/mcp'})
}
