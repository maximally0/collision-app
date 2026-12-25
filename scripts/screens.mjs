import {mkdir} from 'node:fs/promises'
import sharp from 'sharp'
const folder=process.argv[2]||'.cache/inspection'
await mkdir('public/demo',{recursive:true})
for(const key of ['library-1440','library-390','focus-1440','listen-1440','page-1440','page-390','voices-390','sound-390']){
  await sharp(folder+'/'+key+'.png').webp({quality:93,smartSubsample:true}).toFile('public/demo/'+key+'.webp')
}
