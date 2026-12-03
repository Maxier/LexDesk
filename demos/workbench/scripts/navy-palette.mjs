import fs from 'node:fs';
const exact={'#193e35':'#182d45','#25483a':'#213a57','#f5f6f2':'#f7f7f4','#f6f7f2':'#f7f7f4','#24594f':'#2c4e73','#79a99b':'#8ca9c5','#c4aa72':'#7b8fa8','#e3d6b5':'#d5dfeb'};
function navy(hex){
 if(exact[hex.toLowerCase()]) return exact[hex.toLowerCase()];
 const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255);
 const l=(Math.max(...rgb)+Math.min(...rgb))/2;
 if(l>.98)return hex;
 const s=l>.9?.12:l>.75?.19:l>.45?.25:.43;
 const c=(1-Math.abs(2*l-1))*s,h=215/60,x=c*(1-Math.abs(h%2-1)),m=l-c/2;
 return '#'+[0,x,c].map(v=>Math.round((v+m)*255).toString(16).padStart(2,'0')).join('');
}
const css=fs.readFileSync('src/forest.css','utf8').replace(/#[0-9a-f]{6}\b/gi,navy).replace('Forest green and champagne','Navy and warm white');
fs.writeFileSync('src/navy.css',css);
const component=fs.readFileSync('src/PremiumWorkbench.jsx','utf8').replace(/#[0-9a-f]{6}\b/gi,navy);
fs.writeFileSync('src/PremiumWorkbench.jsx',component);
