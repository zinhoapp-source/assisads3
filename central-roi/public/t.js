/* Central ROI — rastreador. <script src="https://SEU-DOMINIO/t.js" data-p="ID_DO_PROJETO" async></script> */
(function(){var s=document.currentScript,p=s&&s.dataset.p,base=s&&new URL(s.src).origin;if(!p)return;
var k='cr_sid',id;try{id=localStorage.getItem(k)||(Math.random().toString(36).slice(2)+Date.now().toString(36));localStorage.setItem(k,id)}catch(e){id=Math.random().toString(36).slice(2)}
function send(t){var b=JSON.stringify({type:t,session:id,url:location.href});if(navigator.sendBeacon)navigator.sendBeacon(base+'/collect/'+p,b);else fetch(base+'/collect/'+p,{method:'POST',body:b,keepalive:true})}
send('page_view');window.centralRoi={checkout:function(){send('initiate_checkout')},lead:function(){send('lead')}};
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.href;
 if(/checkout|pay\.|wiven|hotmart|kiwify|eduzz|pagamento/i.test(h)){send('initiate_checkout');try{var u=new URL(h);new URLSearchParams(location.search).forEach(function(v,n){if(/^utm_/.test(n)&&!u.searchParams.has(n))u.searchParams.set(n,v)});a.href=u}catch(x){}}},true);})();
