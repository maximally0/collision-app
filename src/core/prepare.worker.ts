import {prepare} from './document'
self.onmessage=event=>{
  const {doc,dictionary}=event.data
  try{self.postMessage({reading:prepare(doc,dictionary)})}
  catch(e){self.postMessage({error:e instanceof Error?e.message:'The document could not be processed.'})}
}
