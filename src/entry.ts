const surface=new URLSearchParams(location.search).get('surface');
if(surface==='controller') { void import('./native/controller').then(m=>m.startController()); }
else if(surface==='ruler') { void import('./native/rulers').then(m=>m.startRuler()); }
else { void import('./native/client').then(m=>m.installNativeBridge()).then(()=>import('./main')).catch(error=>{console.error(error);document.getElementById('root')!.textContent=String(error);}); }
