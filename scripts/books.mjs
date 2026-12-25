// Rebuild the reading editions from the corresponding UTF-8 public-domain source files.
// Run from repository root, e.g. node scripts/books.mjs .cache/books
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs'
import { join } from 'node:path'
const books = [
  [11,'Alice’s Adventures in Wonderland','Lewis Carroll',/^CHAPTER [IVXL]+\.\n([^\n]+)/gm,12],
  [35,'The Time Machine','H. G. Wells',/^ [IVXL]+\.\n ([^\n]+)|^ (Epilogue)$/gm,17],
  [289,'The Wind in the Willows','Kenneth Grahame',/^[IVXL]+\.\n([^\n]+)/gm,12],
  [1661,'The Adventures of Sherlock Holmes','Arthur Conan Doyle',/^[IVXL]+\. ([A-Z][^\n]+)/gm,12]
]
mkdirSync('public/books',{recursive:true})
const list=[]
for(const [id,title,author,heading,count] of books){
  const text = readFileSync(join(process.argv[2]??'.cache/books',id+'.txt'),'utf-8')
    .replaceAll('\r','').split('*** END OF')[0].replace(/\[Illustration[^\]]*]/gi, '')
  let matches=Array.from(text.matchAll(heading))
  if (id===35) matches=matches.filter((m,i)=>i!==0||!m[2])
  if(matches.length!==count) throw Error(title+' has '+matches.length+' headings')
  const chapters=matches.map((match,i)=>{
    const raw=match[1]||match[2]
    const heading=raw===raw.toUpperCase()?raw.toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase()).replace(/\b(Of|The|In|And|At|To|A)\b/g,(w,idx)=>idx?w.toLowerCase():w).replace(/’S/g,'’s'):raw
    const paragraphs=text.slice(match.index+match[0].length,matches[i+1]?.index)
      .trim().split(/\n\s*\n/).map(block=>block.replace(/\s+/g,' ').replaceAll('_','').trim())
      .filter(p=>p && !/^(?:[IVX]+\.|THE END|[*\s]+)$/.test(p))
    if(!paragraphs.length) throw Error('Missing '+heading)
    return {title:heading,paragraphs}
  })
  const doc={title,author,language:'en',format:'Book',sourceURL:'https://www.gutenberg.org/ebooks/'+id,chapters}
  const words=chapters.flatMap(c=>c.paragraphs).join(' ').split(/\s+/).length
  if (/Gutenberg/i.test(JSON.stringify(chapters))) throw Error('Check front/back matter for '+title)
  console.log(title,chapters.length,words,chapters.at(-1).paragraphs.at(-1).slice(-100))
  writeFileSync('public/books/'+id+'.json',JSON.stringify(doc,null,2)+'\n')
  list.push({id:String(id),title,author,words,chapters:chapters.length,excerpt:chapters[0].paragraphs[0].slice(0,155).split(' ').slice(0,-1).join(' ')+'…'})
}
writeFileSync('src/content/catalogue.json',JSON.stringify(list,null,2)+'\n')
