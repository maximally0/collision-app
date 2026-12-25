import sharp from 'sharp'
import {mkdir,readFile} from 'node:fs/promises'
await mkdir('public/icons',{recursive:true})
const svg=await readFile('public/icon.svg')
for(const [name,size] of [['192',192],['512',512],['apple',180]]) {
  await sharp(svg).resize(size,size).png().toFile('public/icons/'+name+'.png')
}
await sharp({create:{width:512,height:512,channels:3,background:'#f6532c'}}).composite([{input:await sharp(svg).resize(402).png().toBuffer(),gravity:'center'}]).png().toFile('public/icons/mask.png')
