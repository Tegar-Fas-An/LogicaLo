#!/bin/bash
# E2E satu-paket: spawn server -> buka app -> verifikasi restorasi pasca-restart + kedip
cd /home/z/my-project
setsid ./node_modules/.bin/next dev -p 3000 >> dev.log 2>&1 < /dev/null &
for i in $(seq 1 25); do
  sleep 1
  code=$(curl -s -o /dev/null -w "%{http_code}" -m 2 "http://localhost:3000/api/health" 2>/dev/null)
  [ "$code" = "200" ] && break
done
echo "server health: $code (t=${i}s)"

agent-browser open "http://localhost:81/" >/dev/null 2>&1
sleep 3

# 1) pasang probe + cek restorasi (server baru = memori kosong -> wajib dari DB)
agent-browser eval '(()=>{try{const f=document.querySelector("iframe").contentWindow;if(!f)return "noiframe";f.eval("window.__p=()=>JSON.stringify({gates:gates.size,wires:wires.size,stat:document.getElementById(\"statSrv\").textContent,CID:localStorage.getItem(\"logiclab_circuit\")});window.__run=(s)=>String(eval(s));window.__s3=[];window.__iv3=setInterval(()=>{const l=document.querySelectorAll(\".node-lamp\")[0];__s3.push(l&&l.classList.contains(\"on\")?1:0)},100)");return f.__p();}catch(e){return "err:"+e.message}})()'
sleep 0.5

# 2) komposisi rangkaian yang terpulihkan
agent-browser eval 'document.querySelector("iframe").contentWindow.__run("JSON.stringify({types:[...gates.values()].map(n=>n.type).sort().join(\",\"),swOn:[...gates.values()].some(n=>n.type===\"SWITCH\"&&n.on)})")'

# 3) sampel kedip lampu (harus ~2Hz: ~50% nyala)
sleep 2.5
agent-browser eval 'document.querySelector("iframe").contentWindow.__run("clearInterval(window.__iv3);\"blink=\"+__s3.filter(x=>x===1).length+\"/\"+__s3.length")'

# 4) console error cek
agent-browser errors 2>&1 | tail -3
