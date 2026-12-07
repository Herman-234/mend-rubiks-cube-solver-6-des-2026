// Rubik's Cube solver v2 — two-phase IDA*, combined sliceTwist/sliceFlip pruning.
// Node 22+, no dependencies. Reads MAKEFUN_INPUT_DIR/*/cube.txt (54 facelets),
// writes MAKEFUN_OUTPUT_DIR/*/solution.txt. Deterministic (fixed node budgets).
import {readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync} from "node:fs";
import {join} from "node:path";
// Directions: 0=+x 1=-x 2=+y 3=-y 4=+z 5=-z. Rotation = [img+x, img+y, img+z].
const NEG=(d:number)=>d^1;
const VEC=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const RDIR=(r:number[],d:number)=>{const i=r[d>>1];return (d&1)?NEG(i):i;};
const RPOS=(r:number[],p:number[])=>{const o=[0,0,0];for(let i=0;i<3;i++){const v=VEC[r[i]],c=p[i];o[0]+=c*v[0];o[1]+=c*v[1];o[2]+=c*v[2];}return o;};
const ROT=[[4,2,1],[0,5,2],[3,0,4],[5,2,0],[0,4,3],[2,1,4]]; // U R F D L B (clockwise from outside)
const MNAMES=["U","U2","U'","R","R2","R'","F","F2","F'","D","D2","D'","L","L2","L'","B","B2","B'"];
// Corner slots: 3 facelet indices in cyclic order (U/D facelet first).
const CF=[[8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51]];
// Edge slots: 2 facelet indices, primary (U/D for 0-7, F/B for 8-11) first.
const EF=[[5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14]];
const CPOS=[[1,1,1],[-1,1,1],[-1,1,-1],[1,1,-1],[1,-1,1],[-1,-1,1],[-1,-1,-1],[1,-1,-1]];
const EPOS=[[1,1,0],[0,1,1],[-1,1,0],[0,1,-1],[1,-1,0],[0,-1,1],[-1,-1,0],[0,-1,-1],[1,0,1],[-1,0,1],[-1,0,-1],[1,0,-1]];
const FDIR=(i:number)=>i<9?2:i<18?0:i<27?4:i<36?3:i<45?1:5; // facelet index -> normal dir
const key=(p:number[])=>p[0]+","+p[1]+","+p[2];
const CPOS2SLOT=new Map(CPOS.map((p,i)=>[key(p),i]));
const EPOS2SLOT=new Map(EPOS.map((p,i)=>[key(p),i]));
const CCOL=["URF","UFL","ULB","UBR","DFR","DLF","DLB","DRB"].map(s=>[...s].sort().join(""));
const ECOL=["UR","UF","UL","UB","DR","DF","DL","DB","FR","FL","BL","BR"].map(s=>[...s].sort().join(""));
// Parse a 54-letter facelet string (Kociemba order U,R,F,D,L,B) into cp/co/ep/eo.
function parse(s:string){
  const cp=new Array(8),co=new Array(8),ep=new Array(12),eo=new Array(12);
  for(let i=0;i<8;i++){
    const f=CF[i].map(j=>s[j]), sorted=[...f].sort().join("");
    cp[i]=CCOL.indexOf(sorted);
    const ud=f.findIndex(c=>c==="U"||c==="D");
    co[i]=ud; // cyclic order starts at U/D facelet, so index of U/D color = twist
  }
  for(let i=0;i<12;i++){
    const f=EF[i].map(j=>s[j]), sorted=[...f].sort().join("");
    ep[i]=ECOL.indexOf(sorted);
    // Oriented iff the cubie's primary colour sits on the slot's primary facelet
    // (f[0]): U/D for UD cubies, F/B for middle cubies — keyed on the cubie,
    // not the slot, so cross-case cubies are judged by their own primary colour.
    const prim=ep[i]<8?(c:string)=>c==="U"||c==="D":(c:string)=>c==="F"||c==="B";
    eo[i]=prim(f[0])?0:1;
  }
  return {cp,co,ep,eo};
}

// ---- Move tables, derived from the 3D geometry (not memorised) ----
// For each basic quarter-turn, move the cubie in every slot through the rotation
// and read off where it lands, its twist (index of its U/D sticker in the target
// slot's cyclic order) and its flip (primary sticker on a reference face?).
const CH=[2,2,2,2,3,3,3,3]; // corner U/D home dir (+y U layer, -y D layer)
const EH=[2,2,2,2,3,3,3,3,4,4,5,5]; // edge primary home dir
const FACE_AXIS=[1,0,2,1,0,2]; // U R F D L B -> axis of the face normal (x=0,y=1,z=2)
const FACE_SIGN=[1,1,1,-1,-1,-1]; // U R F +1, D L B -1
function basicMove(f:number){
  const r=ROT[f], axis=FACE_AXIS[f], sign=FACE_SIGN[f];
  const cp=new Array(8), co=new Array(8), ep=new Array(12), eo=new Array(12);
  for(let i=0;i<8;i++){
    if(CPOS[i][axis]!==sign){cp[i]=i;co[i]=0;continue;} // off-face cubies stay put
    const j=CPOS2SLOT.get(key(RPOS(r,CPOS[i])))!;
    cp[j]=i;
    const nd=RDIR(r,CH[i]);
    co[j]=CF[j].map(FDIR).indexOf(nd);
  }
  for(let i=0;i<12;i++){
    if(EPOS[i][axis]!==sign){ep[i]=i;eo[i]=0;continue;} // off-face cubies stay put
    const j=EPOS2SLOT.get(key(RPOS(r,EPOS[i])))!;
    ep[j]=i;
    const nd=RDIR(r,EH[i]);
    // eo keyed on the DESTINATION slot j (its primary faces), not the source cubie.
    eo[j]=(j<8?(nd===2||nd===3):(nd===4||nd===5))?0:1;
  }
  return {cp,co,ep,eo};
}
function compose(a:any,b:any){ // apply a, then b
  const cp=new Array(8),co=new Array(8),ep=new Array(12),eo=new Array(12);
  for(let i=0;i<8;i++){cp[i]=a.cp[b.cp[i]];co[i]=(a.co[b.cp[i]]+b.co[i])%3;}
  for(let i=0;i<12;i++){ep[i]=a.ep[b.ep[i]];eo[i]=(a.eo[b.ep[i]]+b.eo[i])%2;}
  return {cp,co,ep,eo};
}
const BASIC=[0,1,2,3,4,5].map(basicMove);
const MOVES:number[][]=[]; // 18 moves: face*3 + (0=cw,1=double,2=ccw)
const CPM:any[]=[],COM:any[]=[],EPM:any[]=[],EOM:any[]=[];
for(let f=0;f<6;f++){
  const m1=BASIC[f], m2=compose(m1,m1), m3=compose(m2,m1);
  for(const m of [m1,m2,m3]){CPM.push(m.cp);COM.push(m.co);EPM.push(m.ep);EOM.push(m.eo);}
}
const OPP=[3,4,5,0,1,2]; // opposite face
function applyMove(st:any,m:number){
  const cp=new Array(8),co=new Array(8),ep=new Array(12),eo=new Array(12);
  for(let i=0;i<8;i++){cp[i]=st.cp[CPM[m][i]];co[i]=(st.co[CPM[m][i]]+COM[m][i])%3;}
  for(let i=0;i<12;i++){ep[i]=st.ep[EPM[m][i]];eo[i]=(st.eo[EPM[m][i]]+EOM[m][i])%2;}
  return {cp,co,ep,eo};
}

// ---- Coordinates ----
// twist: base-3 of co (co[0] most significant, co[7] implied by sum%3==0). flip: base-2
// of eo (eo[11] implied). slice: which 4 of 12 UD edges are the middle (FR,FL,BL,BR)
// edges, as a combination index (0..494). cp: corner permutation (0..40319).
// ep8: permutation of the 8 UD edges (0..40319). sp: order of the 4 slice edges (0..23).
const POW3=[1,3,9,27,81,243,729,2187];
const POW2=[1,2,4,8,16,32,64,128,256,512,1024,2048];
const FACT=[1,1,2,6,24,120,720,5040,40320];
function twistIdx(co:number[]){let x=0;for(let i=0;i<7;i++)x+=co[i]*POW3[6-i];return x;}
function flipIdx(eo:number[]){let x=0;for(let i=0;i<11;i++)x+=eo[i]*POW2[10-i];return x;}
function combIdx(chosen:boolean[],n:number,k:number){ // colex rank of k-subset (0..C(n,k)-1)
  const pos:number[]=[];for(let i=0;i<n;i++)if(chosen[i])pos.push(i);
  let r=0;for(let j=0;j<k;j++)r+=binom(pos[j],j+1);return r;
}
function binom(n:number,k:number){if(k<0||k>n)return 0;let r=1;for(let i=0;i<k;i++)r=r*(n-i)/(i+1);return Math.round(r);}
function sliceIdx(ep:number[]){ // which UD-edge slots hold a middle edge
  const chosen=new Array(12).fill(false);
  for(let i=0;i<12;i++)if(ep[i]>=8)chosen[i]=true;
  return combIdx(chosen,12,4);
}
function permIdx(p:number[],n:number){let x=0;for(let i=0;i<n;i++){let c=0;for(let j=i+1;j<n;j++)if(p[j]<p[i])c++;x+=c*FACT[n-1-i];}return x;}
function slicePermIdx(ep:number[]){ // order of the 4 middle edges in UD-edge slots
  const a:number[]=[];for(let i=0;i<12;i++)if(ep[i]>=8)a.push(ep[i]-8);
  return permIdx(a,4);
}
function ep8Idx(ep:number[]){const a:number[]=[];for(let i=0;i<12;i++)if(ep[i]<8)a.push(ep[i]);return permIdx(a,8);}

// ---- Coordinate move tables ----
// Unrank a permutation (factorial number system): rank -> array of n distinct labels.
function permUnrank(r:number,n:number){
  const pool:number[]=[];for(let i=0;i<n;i++)pool.push(i);
  const out:number[]=[];let x=r;
  for(let i=0;i<n;i++){const f=FACT[n-1-i],d=Math.floor(x/f);x%=f;out.push(pool.splice(d,1)[0]);}
  return out;
}
function coUnrank(t:number){const co=new Array(8);let s=0;for(let i=0;i<7;i++){co[i]=Math.floor(t/POW3[6-i])%3;s+=co[i];}co[7]=(3-(s%3))%3;return co;}
function eoUnrank(f:number){const eo=new Array(12);let s=0;for(let i=0;i<11;i++){eo[i]=Math.floor(f/POW2[10-i])%2;s+=eo[i];}eo[11]=(2-(s%2))%2;return eo;}
function sliceUnrank(r:number){ // colex inverse: the 4 slots holding middle edges
  const pos:number[]=[];let x=r;
  for(let j=3;j>=0;j--){let p=j;while(binom(p+1,j+1)<=x)p++;pos.unshift(p);x-=binom(p,j+1);}
  return pos;
}
// Build twist/flip/slice move tables by realising each coordinate with a cubie state.
function buildCoordTables(){
  const twistM=new Uint16Array(2187*18), flipM=new Uint16Array(2048*18), sliceM=new Uint16Array(495*18);
  const idCp=[0,1,2,3,4,5,6,7], idEp=[0,1,2,3,4,5,6,7,8,9,10,11];
  for(let t=0;t<2187;t++){
    const co=coUnrank(t);
    for(let m=0;m<18;m++){const nc=new Array(8);for(let i=0;i<8;i++)nc[i]=(co[CPM[m][i]]+COM[m][i])%3;twistM[t*18+m]=twistIdx(nc);}
  }
  for(let f=0;f<2048;f++){
    const eo=eoUnrank(f);
    for(let m=0;m<18;m++){const ne=new Array(12);for(let i=0;i<12;i++)ne[i]=(eo[EPM[m][i]]+EOM[m][i])%2;flipM[f*18+m]=flipIdx(ne);}
  }
  for(let s=0;s<495;s++){
    const pos=sliceUnrank(s), ep=new Array(12);
    const ud:number[]=[];for(let i=0;i<12;i++)if(!pos.includes(i))ud.push(i);
    for(let i=0;i<12;i++)ep[i]=pos.includes(i)?8+pos.indexOf(i):ud.indexOf(i);
    for(let m=0;m<18;m++){const ne=new Array(12);for(let i=0;i<12;i++)ne[i]=ep[EPM[m][i]];sliceM[s*18+m]=sliceIdx(ne);}
  }
  return {twistM,flipM,sliceM};
}

// ---- Phase-2 coordinate move tables (G1 moves only; slice fixed to slots 8..11) ----
const G1=[0,1,2,9,10,11,4,13,7,16]; // U U2 U' D D2 D' R2 L2 F2 B2
function buildPhase2Tables(){
  const cpM=new Uint16Array(40320*10), epM=new Uint16Array(40320*10), spM=new Uint16Array(24*10);
  for(let c=0;c<40320;c++){
    const p=permUnrank(c,8);
    for(let k=0;k<10;k++){const m=G1[k],np=new Array(8);for(let i=0;i<8;i++)np[i]=p[CPM[m][i]];cpM[c*10+k]=permIdx(np,8);}
  }
  for(let e=0;e<40320;e++){
    const p=permUnrank(e,8), ep=new Array(12);
    for(let i=0;i<8;i++)ep[i]=p[i]; for(let i=8;i<12;i++)ep[i]=i;
    for(let k=0;k<10;k++){const m=G1[k],ne=new Array(12);for(let i=0;i<12;i++)ne[i]=ep[EPM[m][i]];epM[e*10+k]=ep8Idx(ne);}
  }
  for(let s=0;s<24;s++){
    const p=permUnrank(s,4), ep=new Array(12);
    for(let i=0;i<8;i++)ep[i]=i; for(let i=8;i<12;i++)ep[i]=8+p[i-8];
    for(let k=0;k<10;k++){const m=G1[k],ne=new Array(12);for(let i=0;i<12;i++)ne[i]=ep[EPM[m][i]];spM[s*10+k]=slicePermIdx(ne);}
  }
  return {cpM,epM,spM};
}
// BFS pruning table over a pair of coordinates. start=(a0,b0). t1/t2 are move tables
// indexed [coord*stride + k] where k is the position in `moves` (stride=moves.length).
function bfsPair(n1:number,n2:number,a0:number,b0:number,t1:Uint16Array,t2:Uint16Array,moves:number[]){
  const tab=new Int16Array(n1*n2).fill(-1);
  const q=new Int32Array(n1*n2);let qh=0,qt=0;
  const start=a0*n2+b0;tab[start]=0;q[qt++]=start;
  const stride=moves.length;
  while(qh<qt){
    const cur=q[qh++], a=(cur/n2)|0, b=cur%n2, d=tab[cur]+1;
    for(let k=0;k<stride;k++){
      const nxt=t1[a*stride+k]*n2+t2[b*stride+k];
      if(tab[nxt]<0){tab[nxt]=d;q[qt++]=nxt;}
    }
  }
  return tab;
}

// ---- Search ----
// Tables bundle (loaded from .bin files in tables/ next to main.ts, else built in-memory).
let T:any=null;
const SLICE_GOAL=494; // colex rank of middle edges in slots FR,FL,BL,BR (8,9,10,11)
const ALL18=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17];
const faceOf=(m:number)=>(m/3)|0;
function faceOk(prev:number,m:number){ // no same face twice; opposite face only in rising order
  if(prev<0)return true;
  const f=faceOf(m), pf=faceOf(prev);
  if(f===pf)return false;
  if(OPP[pf]===f&&f<pf)return false;
  return true;
}
let NODES=0, NODE_CAP=20000000, BUDGET_OUT=false;
// Phase-2 IDA*: shortest G1 sequence from a G1 state, bounded by `limit` moves.
// `prev` is the last move of the phase-1 prefix, so phase 2 never repeats its face.
function phase2(cp:number,ep:number,sp:number,limit:number,prev:number){
  const h0=Math.max(T.cpSlice[cp*24+sp],T.epSlice[ep*24+sp]);
  const path:number[]=[];
  let found:number[]|null=null;
  function dfs(cp:number,ep:number,sp:number,depth:number,bound:number,prev:number):boolean{
    if(NODES++>NODE_CAP){BUDGET_OUT=true;return true;}
    const h=Math.max(T.cpSlice[cp*24+sp],T.epSlice[ep*24+sp]);
    if(depth+h>bound)return false;
    if(h===0){found=[...path];return true;}
    for(let k=0;k<10;k++){
      const m=G1[k];
      if(!faceOk(prev,m))continue;
      path.push(m);
      if(dfs(T.cpM[cp*10+k],T.epM[ep*10+k],T.spM[sp*10+k],depth+1,bound,m)){path.pop();return true;}
      path.pop();
    }
    return false;
  }
  for(let bound=h0;bound<=limit;bound++){
    if(dfs(cp,ep,sp,0,bound,prev))break;
  }
  return found;
}
// Keep-searching phase 1 (the reference solver's strategy): enumerate EVERY phase-1
// prefix at depth d1 = d1min, d1min+1, ... while d1 < bestLen, running phase 2 inline
// for each G1 prefix that can still improve the best total. No candidate cap: the
// old 32+32 cap left shorter totals undiscovered (a deeper prefix with a much shorter
// phase 2 beats a shallow prefix with a long one). One shared node budget for both
// phases, as the reference does.
let BEST:number[]|null=null, BESTLEN=99, P1COUNT=0;
function tryPhase2(st:any,prefix:number[]){
  const d1=prefix.length;
  if(d1>=BESTLEN||BUDGET_OUT)return;
  let g1=st;
  for(const m of prefix)g1=applyMove(g1,m);
  const cp=permIdx(g1.cp,8),ep=ep8Idx(g1.ep),sp=slicePermIdx(g1.ep);
  const h0=Math.max(T.cpSlice[cp*24+sp],T.epSlice[ep*24+sp]);
  if(d1+h0>=BESTLEN)return; // cannot improve: skip the phase-2 search entirely
  const p2=phase2(cp,ep,sp,BESTLEN-d1-1,prefix[d1-1]);
  if(p2){const total=[...prefix,...p2];if(total.length<BESTLEN){BESTLEN=total.length;BEST=total;}}
}
function phase1Enum(st:any,tw:number,fl:number,sl:number,d1:number){
  const path:number[]=[];
  function dfs(tw:number,fl:number,sl:number,depth:number,prev:number):boolean{
    if(NODES++>NODE_CAP){BUDGET_OUT=true;return true;}
    const h=Math.max(T.sliceTwist[sl*2187+tw],T.sliceFlip[sl*2048+fl]);
    if(depth+h>d1)return false;
    if(depth===d1){
      if(h===0){
        P1COUNT++;
        // A prefix ending in a G1 move is redundant: phase 2 from the shorter
        // prefix can start with that move and reach the same total.
        if(d1===0||!G1.includes(path[d1-1]))tryPhase2(st,path);
      }
      return false;
    }
    for(let m=0;m<18;m++){
      if(!faceOk(prev,m))continue;
      path.push(m);
      if(dfs(T.twistM[tw*18+m],T.flipM[fl*18+m],T.sliceM[sl*18+m],depth+1,m)){path.pop();return true;}
      path.pop();
    }
    return false;
  }
  dfs(tw,fl,sl,0,-1);
}
function solveCube(st:any){
  NODES=0;BUDGET_OUT=false;BEST=null;BESTLEN=99;P1COUNT=0;
  const tw=twistIdx(st.co),fl=flipIdx(st.eo),sl=sliceIdx(st.ep);
  const d1min=Math.max(T.sliceTwist[sl*2187+tw],T.sliceFlip[sl*2048+fl]);
  for(let d1=d1min;d1<BESTLEN&&!BUDGET_OUT;d1++)phase1Enum(st,tw,fl,sl,d1);
  return {moves:BEST,len:BESTLEN,d1:d1min,cands:P1COUNT,nodes:NODES,budgetOut:BUDGET_OUT};
}

// ---- Tables: build / save / load, and CLI ----
import {fileURLToPath, pathToFileURL} from "node:url";
const HERE=join(fileURLToPath(import.meta.url),"..");
const TDIR=join(HERE,"tables");
const TABLE_FILES:[string,string,number][]=[
  ["twistM","u16",2187*18],["flipM","u16",2048*18],["sliceM","u16",495*18],
  ["cpM","u16",40320*10],["epM","u16",40320*10],["spM","u16",24*10],
  ["sliceTwist","i16",495*2187],["sliceFlip","i16",495*2048],
  ["cpSlice","i16",40320*24],["epSlice","i16",40320*24],
];
function buildAllTables(){
  const c=buildCoordTables();
  const p2=buildPhase2Tables();
  const sliceTwist=bfsPair(495,2187,SLICE_GOAL,0,c.sliceM,c.twistM,ALL18);
  const sliceFlip=bfsPair(495,2048,SLICE_GOAL,0,c.sliceM,c.flipM,ALL18);
  const cpSlice=bfsPair(40320,24,0,0,p2.cpM,p2.spM,[0,1,2,3,4,5,6,7,8,9]);
  const epSlice=bfsPair(40320,24,0,0,p2.epM,p2.spM,[0,1,2,3,4,5,6,7,8,9]);
  return {...c,...p2,sliceTwist,sliceFlip,cpSlice,epSlice};
}
function saveTables(t:any){
  mkdirSync(TDIR,{recursive:true});
  for(const [name] of TABLE_FILES){
    const a=t[name];
    writeFileSync(join(TDIR,name+".bin"),Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
}
function loadTables(){
  const t:any={};
  for(const [name,kind,len] of TABLE_FILES){
    const b=Buffer.from(readFileSync(join(TDIR,name+".bin")));
    t[name]=kind==="u16"?new Uint16Array(b.buffer,b.byteOffset,len):new Int16Array(b.buffer,b.byteOffset,len);
  }
  return t;
}
function tablesExist(){return TABLE_FILES.every(([n])=>existsSync(join(TDIR,n+".bin")));}
const args=process.argv.slice(2);
if(args.includes("--gen-tables")){
  const t0=Date.now();
  saveTables(buildAllTables());
  console.log("tables built in "+((Date.now()-t0)/1000).toFixed(1)+"s");
  process.exit(0);
}
// ---- Self-test (dev only): KIT_CUBE_MJS=<path to kit cube.mjs> node main.ts --self-test ----
if(args.includes("--self-test")){
  const fail=(m:string)=>{console.error("SELF-TEST FAIL: "+m);process.exit(1);};
  const eq=(a:any,b:any,m:string)=>{if(JSON.stringify(a)!==JSON.stringify(b))fail(m+" got "+JSON.stringify(a)+" want "+JSON.stringify(b));};
  let kit:any=null;
  const id=parse("UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB"); // T1 solved->identity
  eq(id.cp,[0,1,2,3,4,5,6,7],"solved cp");eq(id.co,[0,0,0,0,0,0,0,0],"solved co");
  eq(id.ep,[0,1,2,3,4,5,6,7,8,9,10,11],"solved ep");eq(id.eo,[0,0,0,0,0,0,0,0,0,0,0,0],"solved eo");
  const kitPath=process.env.KIT_CUBE_MJS;
  if(!kitPath){console.log("SELF-TEST: KIT_CUBE_MJS unset, kit-anchored tests skipped");}
  else{
    kit=await import(pathToFileURL(kitPath).href);
    for(let f=0;f<6;f++){ // T2: all 6 basic moves match kit BASIC exactly
      eq(BASIC[f].cp,kit.BASIC[f].cp,"BASIC["+f+"].cp");eq(BASIC[f].co,kit.BASIC[f].co,"BASIC["+f+"].co");
      eq(BASIC[f].ep,kit.BASIC[f].ep,"BASIC["+f+"].ep");eq(BASIC[f].eo,kit.BASIC[f].eo,"BASIC["+f+"].eo");
    }
    console.log("SELF-TEST: BASIC tables match kit for all 6 faces");
    const {Cube}=kit; // T2b: parse agrees with kit Cube on 30 random scrambles
    let sd=12345;const rnd=()=>{sd=(sd*1103515245+12345)&0x7fffffff;return sd/0x7fffffff;};
    for(let t=0;t<30;t++){
      const c=new Cube(),mv:number[]=[],n=5+Math.floor(rnd()*15);
      for(let k=0;k<n;k++)mv.push(Math.floor(rnd()*18));
      c.apply(mv);
      const st=parse(c.toFacelets());
      eq(st.cp,c.cp,"scr"+t+" cp");eq(st.co,c.co,"scr"+t+" co");eq(st.ep,c.ep,"scr"+t+" ep");eq(st.eo,c.eo,"scr"+t+" eo");
    }
    console.log("SELF-TEST: parse matches kit Cube on 30 random scrambles");
  }
  for(let s=0;s<495;s++){ // T3: sliceIdx/sliceUnrank round-trip for all 495
    const pos=sliceUnrank(s),ep=new Array(12),ud:number[]=[];
    for(let i=0;i<12;i++)if(!pos.includes(i))ud.push(i);
    for(let i=0;i<12;i++)ep[i]=pos.includes(i)?8+pos.indexOf(i):ud.indexOf(i);
    if(sliceIdx(ep)!==s)fail("slice round-trip "+s);
  }
  const ct=buildCoordTables(); // T4: flip/twist tables agree with applyMove
  let sd2=999;const rnd2=()=>{sd2=(sd2*1103515245+12345)&0x7fffffff;return sd2/0x7fffffff;};
  for(let t=0;t<40;t++){
    const f=Math.floor(rnd2()*2048),m=Math.floor(rnd2()*18),tw=Math.floor(rnd2()*2187);
    const st={cp:[0,1,2,3,4,5,6,7],co:[0,0,0,0,0,0,0,0],ep:[0,1,2,3,4,5,6,7,8,9,10,11],eo:eoUnrank(f)};
    if(ct.flipM[f*18+m]!==flipIdx(applyMove(st,m).eo))fail("flipM f="+f+" m="+m);
    const st2={cp:[0,1,2,3,4,5,6,7],co:coUnrank(tw),ep:[0,1,2,3,4,5,6,7,8,9,10,11],eo:[0,0,0,0,0,0,0,0,0,0,0,0]};
    if(ct.twistM[tw*18+m]!==twistIdx(applyMove(st2,m).co))fail("twistM tw="+tw+" m="+m);
  }
  if(kit){ // T5: flip BFS cross-check — table BFS vs one kit-Cube BFS
    const seen=new Map<number,number>([[0,0]]);let fr=[0];
    for(let d=0;d<3;d++){const nx:number[]=[];for(const f of fr)for(let m=0;m<18;m++){const nf=ct.flipM[f*18+m];if(!seen.has(nf)){seen.set(nf,d+1);nx.push(nf);}}fr=nx;}
    const brute=new Map<number,number>([[0,0]]);
    let q=[new kit.Cube()];const vis=new Set([0]);
    for(let dd=0;dd<3;dd++){
      const nq:any[]=[];
      for(const c of q)for(let m=0;m<18;m++){
        const nc=c.clone();nc.turn(m);
        const e=flipIdx(parse(nc.toFacelets()).eo);
        if(!vis.has(e)){vis.add(e);brute.set(e,dd+1);nq.push(nc);}
      }
      q=nq;
    }
    for(const [f,d] of seen)if(brute.get(f)!==d)fail("flip BFS f="+f+" table="+d+" kit-brute="+brute.get(f));
    console.log("SELF-TEST: flip BFS cross-check passed ("+seen.size+" coords, kit-anchored)");
  }
  console.log("SELF-TEST: ALL PASS");
  process.exit(0);
}
T=tablesExist()?loadTables():buildAllTables();
const inDir=process.env.MAKEFUN_INPUT_DIR||"practice/input";
let outDir=process.env.MAKEFUN_OUTPUT_DIR||"out";
try{mkdirSync(outDir,{recursive:true});}catch(e){outDir="output";mkdirSync(outDir,{recursive:true});}
const ids=readdirSync(inDir).filter((d:string)=>existsSync(join(inDir,d,"cube.txt"))).sort();
let total=0,solved=0;
const t0=Date.now();
for(const id of ids){
  const s=readFileSync(join(inDir,id,"cube.txt"),"utf8").trim();
  const st=parse(s);
  const r=solveCube(st);
  let ok=false;
  if(r.moves){
    let cur=st;
    for(const m of r.moves)cur=applyMove(cur,m);
    ok=cur.cp.every((v:number,i:number)=>v===i)&&cur.co.every((v:number)=>v===0)
      &&cur.ep.every((v:number,i:number)=>v===i)&&cur.eo.every((v:number)=>v===0);
  }
  const txt=r.moves?r.moves.map((m:number)=>MNAMES[m]).join(" "):"";
  mkdirSync(join(outDir,id),{recursive:true});
  writeFileSync(join(outDir,id,"solution.txt"),txt+"\n");
  console.log(id+": "+(r.moves?r.moves.length:"FAIL")+" moves d1="+r.d1+" cands="+r.cands+" nodes="+r.nodes+(r.budgetOut?" BUDGET-OUT":"")+" "+(ok?"SOLVED":"NOT-SOLVED"));
  if(ok){solved++;total+=r.moves.length;}
}
console.log("mean="+(solved?(total/solved).toFixed(2):"n/a")+" solved="+solved+"/"+ids.length+" time="+((Date.now()-t0)/1000).toFixed(1)+"s");
