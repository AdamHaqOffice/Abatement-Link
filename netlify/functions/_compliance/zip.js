// Small bounded ZIP archive generator without third-party packages.
// ZIP64 is intentionally not supported; callers must enforce a strict size limit.
import { deflateRawSync } from 'node:zlib';
const table=Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;});
export function crc32(buffer){let crc=0xffffffff;for(const b of buffer)crc=table[(crc^b)&0xff]^(crc>>>8);return (crc^0xffffffff)>>>0;}
export function zipFiles(files,{maxBytes=4_000_000}={}){
 if(!Array.isArray(files)||files.length>200)throw new Error('Too many files for this archive');
 const chunks=[],directory=[];let offset=0,totalInput=0;
 for(const {name,data} of files){
  if(!name||name.startsWith('/')||name.includes('..')||name.includes('\\'))throw new Error('Unsafe archive filename');
  const filename=Buffer.from(name,'utf8'),input=Buffer.isBuffer(data)?data:Buffer.from(data),crc=crc32(input);
  totalInput+=input.length;
  if(totalInput>maxBytes)throw new Error('Closeout package exceeds the small-download limit. Download larger documents separately.');
  const compressed=deflateRawSync(input,{level:6});const method=8;
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(method,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(input.length,22);local.writeUInt16LE(filename.length,26);
  chunks.push(local,filename,compressed);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(method,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(input.length,24);central.writeUInt16LE(filename.length,28);central.writeUInt32LE(offset,42);
  directory.push(central,filename);offset+=local.length+filename.length+compressed.length;
 }
 const directoryLength=directory.reduce((n,c)=>n+c.length,0);const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(directoryLength,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,...directory,end]);
}
