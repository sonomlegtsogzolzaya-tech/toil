import assert from 'node:assert/strict';
const presence='#presence-host';
async function ready(page){await page.waitForFunction(()=>['webgl2-skin','poster'].includes(document.querySelector('#presence-host')?.dataset.renderer));}
export async function inspectFonts(page){await page.evaluate(()=>document.fonts.ready);const font=await page.locator('#hero-heading').evaluate(el=>globalThis.getComputedStyle(el).fontFamily);assert.match(font,/Toil Sans/);return{font};}
export async function inspectControls(page,label){
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,label);
 for(const id of ['audio-source','source-language','start-live','manual-check']){const box=await page.locator('#'+id).boundingBox();assert.ok(box&&box.width>10&&box.height>20,`${label}: ${id}`);}
 return{label,overflow};
}
export async function inspectDesign(page,label){
 await ready(page);
 assert.equal(await page.locator('#workspace').isVisible(),false,'Workspace starts hidden');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=globalThis.innerHeight+1),'Landing fits the viewport');
 assert.equal(await page.locator('#app').getAttribute('data-screen'),'landing');
 await page.locator('.minimal-start').click();
 await page.locator('#workspace').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#presence-host')?.dataset.camera==='1.000');
 await inspectControls(page,label);
 assert.equal(await page.locator('#presence-host canvas').count(),1,'Same mounted scene');
 await page.locator('.screen-back').click();
 await page.locator('#workspace').waitFor({state:'hidden'});
 await page.waitForFunction(()=>document.querySelector('#presence-host')?.dataset.camera==='0.000');
 assert.equal(await page.locator('.particle-field canvas').count(),0,'Legacy sphere must not be mounted');
 assert.equal(await page.locator('.hero-type,.experience-bridge').count(),0,'Decorative text sections must not return');
 assert.equal(await page.locator('.minimal-hero p').count(),0);
 const words=(await page.locator('#hero-heading').innerText()).trim().split(/\s+/);assert.equal(words.length,2,'Opening heading stays at two words');
 const renderer=await page.locator(presence).getAttribute('data-renderer');
 assert.ok(['webgl2-skin','poster'].includes(renderer));
 return{label,renderer,headingWords:words.length};
}
export async function inspect3DControls(page,output){
 await page.emulateMedia({reducedMotion:'no-preference'});await page.locator('.nav-wordmark').click();await ready(page);
 const box=await page.locator(presence).boundingBox();const before=Number(await page.locator(presence).getAttribute('data-yaw'));
 await page.mouse.move(box.x+box.width*.93,box.y+box.height*.4);
 await page.waitForFunction(initial=>Math.abs(Number(document.querySelector('#presence-host')?.dataset.yaw)-initial)>.004,before);
 await page.locator('#presence-motion').click();assert.equal(await page.locator(presence).getAttribute('data-motion'),'static');
 await page.locator('#presence-motion').click();assert.equal(await page.locator(presence).getAttribute('data-motion'),'active');
 await page.screenshot({path:`${output}/presence-controls.png`,fullPage:false});
 await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>document.querySelector('#presence-host')?.dataset.motion==='static');
 return{cursorResponse:true,pauseResume:true,reducedMotion:true};
}
export async function inspectAmbientMotion(browser,base,output,errors){
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'});const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 try{await page.goto(base);await ready(page);assert.equal(await page.locator(presence).getAttribute('data-motion'),'active');await page.screenshot({path:`${output}/presence-ambient.png`,fullPage:false});return{renderer:await page.locator(presence).getAttribute('data-renderer'),motion:'active'};}finally{await context.close();}
}
export async function inspectWideDesktop(browser,base,output,errors){
 const context=await browser.newContext({viewport:{width:3420,height:1630},reducedMotion:'reduce'});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.goto(base);await ready(page);
  await page.locator('.minimal-start').click();
  await page.waitForFunction(()=>document.querySelector('#presence-host')?.dataset.camera==='1.000');
  for(const [width,height] of [[3420,1630],[1280,720],[960,720]]){
   await page.setViewportSize({width,height});
   await page.waitForFunction(w=>{
    const host=document.querySelector('#presence-host'),h=host.getBoundingClientRect(),workspace=document.querySelector('#workspace').getBoundingClientRect();
    return Math.abs(h.width-Math.min(w,2240))<1&&Math.abs(h.x+Number(host.dataset.cameraX)-(h.x+workspace.x)/2)<2;
   },width);
   const layout=await page.evaluate(()=>{
    const host=document.querySelector('#presence-host'),h=host.getBoundingClientRect(),workspace=document.querySelector('#workspace').getBoundingClientRect();
    return {hostX:h.x,hostWidth:h.width,workspaceX:workspace.x,portraitX:Number(host.dataset.cameraX),portraitY:Number(host.dataset.cameraY),scale:Number(host.dataset.cameraScale),rootScroll:document.documentElement.scrollWidth,content:document.querySelector('.workspace-content').getBoundingClientRect().width};
   });
   assert.ok(Math.abs(layout.hostWidth-Math.min(width,2240))<1,'bounded scene width');
   assert.ok(Math.abs(layout.hostX+layout.portraitX-(layout.hostX+layout.workspaceX)/2)<2,'camera centered within the actual portrait panel');
   assert.ok(layout.scale<layout.hostWidth*.42*.70,'face fits portrait width');
   if(width>=2240)assert.ok(layout.scale>=560,'wide desktop uses a closer portrait');
   assert.ok(Math.abs(layout.portraitY-layout.scale*1.12-78)<2,'portrait stays near the top of its panel');
   assert.ok(layout.content<=1120&&layout.rootScroll<=width,'controls constrained without horizontal overflow');
   await page.screenshot({path:`${output}/desktop-${width}.png`});
  }
  return {desktopFraming:true};
 }finally{await context.close();}
}
