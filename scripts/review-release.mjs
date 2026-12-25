// Local review of the exact staged blobs or a distribution directory. No network.
import {execFileSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {join,relative} from 'node:path'
const dir=process.argv[2]
const list=dir?readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>relative(dir,join(e.parentPath,e.name)).replaceAll('\\','/')):execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)
const found=[]
const flags=[
 ['home path',/(?:[a-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\s\\"/]+|\/(?:Users|home)\/(?!runner\/)[\w.-]+\/)/i],
 ['private material',/-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----|\b(?:github_pat_|gh[oprsu]_|sk-(?:proj-)?|glpat-|hf_|nfp_)[a-zA-Z0-9_-]{18,}\b|\bAKIA[A-Z0-9]{16}\b/],
 ['embedded credentials',/(?:https?|git):\/\/[^/\s:@]+:[^/\s@]+@/i],
 ['access token',/(?:[?&](?:X-Amz-Signature|access_token|auth_token|api_key|X-Goog-Signature)=|authorization\s*[:=]\s*['"]?Bearer\s+)[a-z0-9%_.-]{16,}/i],
 ['nonpublic npm source',/https?:\/\/(?:[^/]+\.)?(?:internal|corp|local|artifactory)\.[\w.-]+/i],
]
const sizes={};let bytes=0
const batch=dir?null:execFileSync('git',['cat-file','--batch'],{input:list.map(s=>':'+s+'\n').join(''),maxBuffer:256*1024*1024})
let offset=0
for(const path of list){
 let b
 if(dir)b=readFileSync(join(dir,path))
 else{
   const end=batch.indexOf('\n',offset)
   const [oid,type,size]=batch.subarray(offset,end).toString().split(' ')
   if(!oid||type!=='blob')throw new Error('Could not read staged blob '+path)
   b=batch.subarray(end+1,end+1+Number(size))
   offset=end+2+Number(size)
 }
 const ext=path.includes('.')?path.split('.').at(-1):path
 if(!dir&&/(^|\/)(?:\.env.*|node_modules|\.netlify|\.cache|.*\.(?:dat|pem|key|pyc|pfx|cer|zip|7z|log|db|sqlite))($|\/)/i.test(path))found.push({path,issue:'unexpected entry'})
 if(!dir&&b.length>40e6)found.push({path,issue:'large source file'})
 bytes+=b.length
 const binary=b.subarray(0,2048).includes(0)
 if(binary){
    sizes[ext]=(sizes[ext]||0)+1
    if(!dir&&!['png','flac','webp','mp3','mp4'].includes(ext))found.push({path,issue:'unknown binary format'})
 }
 if(!binary||b.length<5000000)for(const [issue,re] of flags){
   let scan=b.toString('utf8')
   if(path==='tests/ingest/imports.test.ts')scan=scan.replace(/https:\/\/[a-z]{4}:[a-z]{4}@example\.org\//g,'fixture')
   if(re.test(scan))found.push({path,issue})
 }
}
console.log({scope:dir||'staged snapshot',files:list.length,bytes,binaries:sizes,findings:found})
if(found.length)process.exitCode=1
