import test from 'node:test'
import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import {createServer} from '../src/server.ts'
import {decode} from '../src/codeup.ts'

for(const format of ['text','file_content']) test('MCP SDK '+format,async()=>{
  const [left,right]=InMemoryTransport.createLinkedPair()
  const client=new Client({name:'independent-test',version:'1'})
  const server=createServer(async input=>{
    const value='% 中文\r\n'+input.file_path+'\nend\n'
    const source=decode({content:Buffer.from(value).toString('base64'),encoding:'base64',size:Buffer.byteLength(value)})
    return format==='text'?source:JSON.stringify({file_content:source})
  })
  try {
    await server.connect(right)
    await client.connect(left)
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['read_file'])
    for(const file_path of ['README.md','+pkg/Example.m']) {
      const result=await client.callTool({name:'read_file',arguments:{repository_id:'12345',file_path,ref:'master'}})
      assert.ok(!result.isError)
      const item=(result.content as {type:string,text:string}[])[0]
      assert.equal(item.type,'text')
      assert.equal(format==='text'?item.text:JSON.parse(item.text).file_content,'% 中文\r\n'+file_path+'\nend\n')
    }
  } finally {await client.close();await server.close()}
})
