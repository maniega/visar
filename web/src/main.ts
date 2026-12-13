import uPlot from 'uplot';import 'uplot/dist/uPlot.min.css';import './style.css';
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const groups:Record<string,string>={summary:'Resumen',cpu:'CPU',memory:'Memoria',disk:'Discos',network:'Red',load:'Carga',swap:'Swap'};
let group='summary',device='',to=Math.floor(Date.now()/1000),from=to-21600,base=[from,to],plots:uPlot[]=[],controller:AbortController|undefined,serial=0,selectTimer:number|undefined;
const colors=['#38bdf8','#56e0c1','#f4b85c','#b99aff','#f07891','#8bcf66'];

/* ---------- formato ---------- */
function fmtNum(v:number,unit:string):string{if(unit==='%')return `${v.toFixed(1)}%`;const a=Math.abs(v);const s=a>=10000?v.toLocaleString('es-ES',{maximumFractionDigits:0}):a>=100?v.toFixed(1):a>=1?v.toFixed(2):v.toFixed(3);return unit?`${s} ${unit}`:s}
const measure=(()=>{const c=document.createElement('canvas').getContext('2d')!;return(t:string,f:string)=>{c.font=f;return c.measureText(t).width}})();
const axisFont='12px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const ySize=(_self:uPlot,values:(string|null)[])=>{let w=0;for(const v of values||[])if(v)w=Math.max(w,measure(v,axisFont));return Math.ceil(w)+14};
const local=(t:number)=>{const d=new Date(t*1000);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)};
function dates(){$<HTMLInputElement>('from').value=local(from);$<HTMLInputElement>('to').value=local(to)}

/* ---------- tema / estado ---------- */
let storedTheme:string|null=null;try{storedTheme=localStorage.getItem('visar-theme')}catch{}
if(storedTheme?storedTheme==='light':matchMedia('(prefers-color-scheme: light)').matches)document.body.classList.add('light');
function setBusy(on:boolean){$('spin').hidden=!on}

/* ---------- ayudas de las gráficas ---------- */
const HELP: Record<string, string> = {
  '%usr': 'Tiempo ejecutando código de usuario, excluido el tiempo de CPU virtualizada.',
  '%user': 'Tiempo ejecutando código de usuario, incluido el tiempo de CPU virtualizada.',
  '%sys': 'Tiempo ejecutando código del kernel, excluidas las interrupciones.',
  '%system': 'Tiempo ejecutando código del kernel, incluidas las interrupciones.',
  '%iowait': 'Tiempo de CPU ociosa con E/S de disco pendiente. No identifica por sí solo un cuello de botella.',
  '%idle': 'Tiempo de CPU ociosa sin E/S de disco pendiente.',
  '%steal': 'Tiempo de espera involuntaria mientras el hipervisor atendía otra CPU virtual.',
  '%nice': 'Tiempo ejecutando procesos de usuario con prioridad nice.',
  '%irq': 'Tiempo atendiendo interrupciones de hardware.',
  '%soft': 'Tiempo atendiendo interrupciones de software.',
  '%guest': 'Tiempo ejecutando un procesador virtual invitado.',
  '%gnice': 'Tiempo ejecutando un procesador virtual invitado con prioridad nice.',
  '%memused': 'Porcentaje de RAM usada según sysstat. Interprétalo junto con la memoria disponible.',
  kbmemused: 'Cantidad de RAM usada según sysstat.',
  kbavail: 'RAM estimada disponible para iniciar aplicaciones sin recurrir a swap.',
  kbmemfree: 'RAM sin usar. Parte de la RAM ocupada por cachés también puede recuperarse.',
  kbcached: 'RAM usada por la caché de datos del kernel.',
  kbbuffers: 'RAM usada por los búferes del kernel.',
  kbcommit: 'Estimación de la memoria necesaria para la carga actual.',
  '%commit': 'Memoria comprometida respecto a RAM más swap. Puede superar el 100%.',
  kbactive: 'RAM activa, usada recientemente.',
  kbinact: 'RAM inactiva, candidata a ser recuperada.',
  kbdirty: 'RAM con datos pendientes de escribir.',
  kbanonpg: 'RAM de páginas anónimas, sin respaldo de archivo.',
  kbslab: 'RAM usada para estructuras de datos del kernel.',
  kbkstack: 'RAM usada por las pilas del kernel.',
  kbpgtbl: 'RAM usada por las tablas de páginas.',
  kbvmused: 'Espacio de memoria virtual usado.',
  kbswpused: 'Espacio de swap ocupado. Puede seguir ocupado después de que termine la presión de RAM.',
  kbswpfree: 'Espacio de swap libre.',
  '%swpused': 'Porcentaje del espacio de swap ocupado.',
  kbswpcad: 'Memoria que volvió a RAM y conserva una copia en swap.',
  '%swpcad': 'Porcentaje del swap ocupado que corresponde a páginas también presentes en RAM.',
  'runq-sz': 'Tareas que se ejecutan o esperan turno de CPU.',
  'plist-sz': 'Número de tareas en la lista del sistema.',
  blocked: 'Tareas bloqueadas esperando que termine una E/S.',
  tps: 'Peticiones de E/S por segundo. Varias solicitudes lógicas pueden combinarse en una petición al dispositivo.',
  'rkB/s': 'Volumen leído por segundo.',
  'wkB/s': 'Volumen escrito por segundo.',
  'dkB/s': 'Volumen descartado por segundo (por ejemplo, TRIM).',
  await: 'Tiempo medio de una petición de E/S, incluida la espera en cola y el servicio.',
  'aqu-sz': 'Número medio de peticiones de E/S en cola. Interprétalo junto con la latencia.',
  'areq-sz': 'Tamaño medio de una petición de E/S.',
  '%util': 'Fracción del intervalo con E/S en curso. Cerca del 100% puede indicar saturación en dispositivos seriales; en SSD y RAID no mide el margen de rendimiento.',
  'rxkB/s': 'Volumen recibido por segundo.',
  'txkB/s': 'Volumen transmitido por segundo.',
  'rxpck/s': 'Paquetes recibidos por segundo.',
  'txpck/s': 'Paquetes transmitidos por segundo.',
  'rxcmp/s': 'Paquetes comprimidos recibidos por segundo.',
  'txcmp/s': 'Paquetes comprimidos transmitidos por segundo.',
  'rxmcst/s': 'Paquetes multicast recibidos por segundo.',
  '%ifutil': 'Tráfico respecto a la velocidad informada del enlace. Depende de que esa velocidad esté disponible.',
};
const metricName = (name: string) => name.slice(name.lastIndexOf(':') + 1);
function helpText(name: string): string {
  if (/^ldavg-(1|5|15)$/.test(name)) return `Carga media de ${name.slice(6)} min: tareas ejecutándose, listas para ejecutar o en espera ininterrumpible.`;
  return HELP[name] ?? `Columna «${name}» de sysstat.`;
}
const chartSubjects: Record<string, string> = {
  cpu: 'Tiempo de CPU por modo', memory: 'Memoria del sistema', disk: 'E/S del dispositivo de bloque',
  network: 'Tráfico de la interfaz', load: 'Carga y tareas del sistema', swap: 'Espacio de intercambio',
};
function chartHelp(title:string,unit:string):string{const sub=chartSubjects[group];const label=`${title}${unit?' ('+unit+')':''}`;const head=sub&&!sub.toLowerCase().includes(title.toLowerCase())?`${label}: ${sub}`:(sub||label);return `${head}. Detalle por serie al pasar el ratón por la leyenda.`}
function seriesHelp(name:string):string{const n=metricName(name);return `${n}: ${helpText(n)}`}

/* ---------- tooltip propio (leyenda de las gráficas) ---------- */
let tipEl:HTMLDivElement|undefined;
function showTip(target:Element,text:string){if(!tipEl){tipEl=document.createElement('div');tipEl.className='tip';tipEl.hidden=true;document.body.append(tipEl)}tipEl.textContent=text;tipEl.hidden=false;const r=target.getBoundingClientRect();const w=tipEl.offsetWidth,h=tipEl.offsetHeight;let x=r.left,y=r.bottom+6;if(x+w>innerWidth-8)x=Math.max(8,innerWidth-w-8);if(y+h>innerHeight-8)y=Math.max(8,r.top-h-6);tipEl.style.left=x+'px';tipEl.style.top=y+'px'}
function hideTip(){if(tipEl)tipEl.hidden=true}

function category(name: string): [string, string] {
  const n = metricName(name);
  if (n === '%util') return ['Tiempo con E/S', '%'];
  if (n === '%ifutil') return ['Utilización de interfaz', '%'];
  if (n.startsWith('%')) return [group === 'cpu' ? 'Tiempo por modo' : 'Porcentajes', '%'];
  if (n === 'await' || n === 'svctm') return ['Latencia', 'ms'];
  if (n === 'areq-sz') return ['Tamaño por petición', 'KiB'];
  if (n === 'avgrq-sz') return ['Tamaño por petición', 'sectores'];
  if (n === 'aqu-sz' || n === 'avgqu-sz') return ['Cola media de E/S', 'peticiones'];
  if (/kB\/s/i.test(n)) return ['Transferencia', 'KiB/s'];
  if (/^(kb|kB)/.test(n)) return ['Capacidad', 'KiB'];
  if (/^(rxpck|txpck|rxcmp|txcmp|rxmcst)\/s$/.test(n)) return ['Paquetes', 'paquetes/s'];
  if (n === 'tps') return ['Transferencias', 'peticiones/s'];
  if (n.startsWith('ldavg-')) return ['Carga media', ''];
  return [n, ''];
}

/* ---------- pestañas y periodos ---------- */
function buttons(){$('tabs').replaceChildren();const q=($<HTMLInputElement>('filter').value||'').trim().toLowerCase();for(const [k,v] of Object.entries(groups)){if(q&&!v.toLowerCase().includes(q))continue;const b=document.createElement('button');b.textContent=v;b.className=k===group?'active':'';b.onclick=()=>{group=k;device='';$<HTMLSelectElement>('device').disabled=k==='summary';$('title').textContent=v;buttons();load()};$('tabs').append(b)}}
const rangeEl=$<HTMLSelectElement>('range');rangeEl.onchange=()=>{const seconds=Number(rangeEl.value);to=Math.floor(Date.now()/1000);from=to-seconds;base=[from,to];dates();load()};

/* ---------- helpers de series ---------- */
const byName=(data:any,re:RegExp)=>data?data.series.find((s:any)=>re.test(s.name)):undefined;
const lastVal=(s:any):number|null=>s&&s.points.length?s.points[s.points.length-1][1]:null;
const latestPoint = (s: any): [number, number] | undefined => s?.points.at(-1);
function latestMetrics(data: any, pattern: RegExp) {
  const metrics = (data?.series ?? []).filter((s: any) => pattern.test(s.name));
  const timestamp = metrics.reduce((latest: number, s: any) => Math.max(latest, latestPoint(s)?.[0] ?? -Infinity), -Infinity);
  return metrics.flatMap((s: any) => {
    const point = latestPoint(s);
    return point?.[0] === timestamp ? [{ name: s.name, value: point[1] }] : [];
  }) as { name: string; value: number }[];
}
const level=(v:number|null,warn:number,bad:number)=>v==null?'':v>=bad?'bad':v>=warn?'warn':'good';

function metric(title:string,value:string,lvl:string,sub:string,tip:string){const el=document.createElement('article');el.className='metric'+(lvl?' '+lvl:'');const h=document.createElement('h3');h.textContent=title;h.title=tip;const v=document.createElement('div');v.className='value';v.textContent=value;const s=document.createElement('div');s.className='sub';s.textContent=sub;el.append(h,v,s);return el}

/* ---------- resumen ---------- */
async function loadSummary(id:number,signal:AbortSignal){
  const q=(g:string)=>{const p=new URLSearchParams({group:g,from:String(from),to:String(to),summary:'true'});return fetch('/api/query?'+p,{signal}).then(r=>r.ok?r.json():r.text().then(t=>{throw Error(t)}))};
  const order=['cpu','memory','load','swap','disk','network'];
  const settled:any[]=[];
  for(let i=0;i<order.length;i+=2){const chunk=await Promise.allSettled(order.slice(i,i+2).map(g=>q(g)));if(id!==serial)return;settled.push(...chunk)}
  const pick=(i:number)=>settled[i]&&settled[i].status==='fulfilled'?settled[i].value:null;
  const cpu=pick(0),mem=pick(1),load=pick(2),swap=pick(3),disk=pick(4),net=pick(5);
  $<HTMLSelectElement>('device').disabled=true;
  clear();
  const anyDemo=[cpu,mem,load,swap,disk,net].find((d:any)=>d&&d.demo);
  const notices = anyDemo ? ['MODO DEMO · datos sintéticos'] : ['Última muestra disponible de cada grupo en el período seleccionado.'];
  settled.forEach((result, index) => {
    const label = groups[order[index]];
    if (result.status === 'rejected') notices.push(`${label}: ${result.reason.message}`);
    else {
      for (const warning of result.value.warnings) notices.push(`${label}: ${warning}`);
      if (result.value.activityMissing) notices.push(`${label}: actividad no recogida en los ficheros consultados`);
    }
  });
  $('notice').textContent = notices.join(' · ');
  const wrap=document.createElement('div');wrap.className='dashboard';$('charts').append(wrap);
  const val = (data: any, re: RegExp) => lastVal(byName(data, re));
  const display = (value: number | null, unit: string) => value == null ? '—' : fmtNum(value, unit);
  const idle = val(cpu, /^%idle$/), wait = val(cpu, /^%iowait$/), steal = val(cpu, /^%steal$/);
  const use = idle == null || wait == null || steal == null ? null : Math.max(0, 100 - idle - wait - steal);
  const cores = cpu?.devices.filter((d: string) => /^\d+$/.test(d)).length ?? 0;
  wrap.append(metric('CPU activa', display(use, '%'), level(use,60,85),
    `usr ${display(val(cpu, /^%(usr|user)$/), '%')} · sys ${display(val(cpu, /^%(sys|system)$/), '%')} · iowait ${display(wait, '%')}`,
    'Tiempo ejecutando trabajo: 100% menos %idle, %iowait y %steal. Los colores son orientativos.'));

  const memUsed = val(mem, /^%memused$/);
  wrap.append(metric('Memoria', display(memUsed, '%'), '',
    `usada ${display(val(mem, /^kbmemused$/), 'KiB')} · disponible ${display(val(mem, /^kbavail$/), 'KiB')}`,
    'RAM usada según sysstat. La RAM disponible estima cuánto se puede asignar sin recurrir a swap.'));

  const l1 = val(load, /^ldavg-1$/);
  wrap.append(metric('Carga', display(l1, ''), '',
    `5 min ${display(val(load, /^ldavg-5$/), '')} · 15 min ${display(val(load, /^ldavg-15$/), '')}${cores ? ` · ${cores} CPU lógicas observadas` : ''}`,
    helpText('ldavg-1')));

  const swUsed = val(swap, /^kbswpused$/), swFree = val(swap, /^kbswpfree$/);
  const swapDisabled = swUsed === 0 && swFree === 0;
  wrap.append(metric('Swap', swapDisabled ? '—' : display(val(swap, /^%swpused$/), '%'), '',
    swapDisabled ? 'Sin swap configurado' : `ocupado ${display(swUsed, 'KiB')}`,
    'Espacio de swap ocupado. Su uso por sí solo no indica presión de memoria actual.'));

  const diskUtil = latestMetrics(disk, /:%util$/);
  const busiest = diskUtil.reduce<typeof diskUtil[number] | undefined>((max, item) => !max || item.value > max.value ? item : max, undefined);
  wrap.append(metric('E/S de disco', display(busiest?.value ?? null, '%'), '',
    busiest ? `${busiest.name.slice(0, -6)} · máximo %util de ${diskUtil.length} dispositivos en la última muestra` : 'Sin datos de E/S',
    helpText('%util')));

  const interfaces = latestMetrics(net, /:(rx|tx)kB\/s$/).filter(s => !s.name.startsWith('lo:'));
  const total = (suffix: string) => {
    const metrics = interfaces.filter(s => s.name.endsWith(suffix));
    return metrics.length ? metrics.reduce((sum, s) => sum + s.value, 0) : null;
  };
  const rx = total(':rxkB/s'), tx = total(':txkB/s');
  wrap.append(metric('Red', display(rx, 'KiB/s'), '', `entrada ${display(rx, 'KiB/s')} · salida ${display(tx, 'KiB/s')}`,
    'Suma de interfaces en el mismo instante, excepto loopback. Las interfaces virtuales pueden contar parte del tráfico más de una vez.'));

  setBusy(false);
}

/* ---------- gráficas ---------- */
function clear(){plots.forEach(p=>p.destroy());plots=[];$('charts').replaceChildren()}
function renderDevice(devices:string[]){const sel=$<HTMLSelectElement>('device');sel.replaceChildren();for(const d of devices){const o=document.createElement('option');o.value=d;o.textContent=d;sel.append(o)}sel.disabled=devices.length<=1}
function statsEl(series: any[], unit: string) {
  const wrap = document.createElement('div');
  wrap.className = 'stats';
  series.forEach((s, i) => {
    const span = document.createElement('span');
    span.className = 'stat';
    const dot = document.createElement('i');
    dot.style.background = colors[i % colors.length];
    span.append(dot);
    const stats = s.stats;
    span.append(stats ? `${s.name} · máx. ${fmtNum(stats.max, unit)} · mín. ${fmtNum(stats.min, unit)} · media ${fmtNum(stats.avg, unit)}` : `${s.name} · sin datos`);
    wrap.append(span);
  });
  return wrap;
}
const axisValues=(unit:string)=>(_self:uPlot,splits:number[])=>splits.map(v=>v==null?'':fmtNum(v,unit));
const seriesValue=(unit:string)=>(_self:uPlot,v:number|null,_si:number,di:number|null)=>di==null?'--':(v==null?'':fmtNum(v,unit));

function renderCharts(data:any){
  const panels=new Map<string,any[]>();
  for(const s of data.series){const [k,u]=category(s.name);const key=k+'|'+u;panels.set(key,[...(panels.get(key)||[]),s])}
  for(const [key,series] of panels){
    const [title,unit]=key.split('|');
    const card=document.createElement('article');
    const h=document.createElement('h3');h.textContent=title+(unit?' · '+unit:'');h.title=chartHelp(title,unit);card.append(h);
    const host=document.createElement('div');card.append(host);$('charts').append(card);
    const times=[...new Set<number>(series.flatMap(s=>s.points.map((p:any)=>p[0])))].sort((a,b)=>a-b);
    const aligned:any=[times,...series.map(s=>{const m=new Map(s.points);return times.map(t=>m.get(t)??null)})];
    const fg=getComputedStyle(document.body).getPropertyValue('--axis').trim(),grid=getComputedStyle(document.body).getPropertyValue('--grid').trim();
    const plot=new uPlot({width:Math.max(240,host.clientWidth),height:245,series:[{},...series.map((s,i)=>({label:s.name,stroke:colors[i%colors.length],width:1.5,spanGaps:true,points:{show:s.points.length===1},value:seriesValue(unit) as any}))],axes:[{stroke:fg,grid:{stroke:grid}},{stroke:fg,grid:{stroke:grid},values:axisValues(unit) as any,size:ySize as any}],scales:{x:{time:true,range:[from,to]}},cursor:{sync:{key:'visar'},drag:{x:true,y:false,setScale:false}},hooks:{setSelect:[u=>{if(u.select.width<5)return;const a=Math.round(u.posToVal(u.select.left,'x')),b=Math.round(u.posToVal(u.select.left+u.select.width,'x'));if(b>a){clearTimeout(selectTimer);selectTimer=window.setTimeout(()=>{from=a;to=b;dates();load()},400)}}]}},aligned,host);
    plots.push(plot);
    const legend=host.querySelector('.u-legend');
    if(legend)legend.querySelectorAll('tr').forEach((tr,i)=>{const text=i===0?'Instante de tiempo (eje X)':seriesHelp(series[i-1].name);tr.addEventListener('mouseenter',()=>showTip(tr,text));tr.addEventListener('mouseleave',hideTip)});
    card.append(statsEl(series,unit));
  }
}

/* ---------- carga ---------- */
async function load(){
  clearTimeout(selectTimer);
  const id=++serial;controller?.abort();controller=new AbortController();
  setBusy(true);
  try{
    if(group==='summary'){await loadSummary(id,controller.signal);return}
    const q=new URLSearchParams({group,from:String(from),to:String(to),points:String(Math.min(1200,Math.max(200,innerWidth))),...(device?{device}:{})});
    const r=await fetch('/api/query?'+q,{signal:controller.signal});
    if(!r.ok)throw Error(await r.text());
    const data=await r.json();
    if(id!==serial)return;
    renderDevice(data.devices);
    if (data.devices.length && !data.devices.includes(device) && ['disk', 'network'].includes(group)) {
      device = data.devices.find((name: string) => group === 'disk' ? !/^(dm-|loop|ram|zram)/.test(name) : name !== 'lo') ?? data.devices[0];
      return load();
    }
    if (device && !data.devices.includes(device)) device = '';
    $<HTMLSelectElement>('device').value=device||'all';
    clear();
    const parts:string[]=[];
    if(data.demo)parts.push('MODO DEMO · datos sintéticos');
    for(const w of data.warnings)parts.push(w);
    if(!data.series.length){if(data.activityMissing)parts.push(`Los ficheros SAR no contienen «${groups[group]}» (actividad no recogida; revisa SADC_OPTIONS/sar)`);else if (data.filesScanned && !data.activityRows && !data.warnings.length) parts.push('No hay muestras de esta actividad en el intervalo');else if (!data.warnings.length) parts.push('No hay datos para la selección')}
    $('notice').textContent=parts.join(' · ');
    renderCharts(data);
    if(id===serial)setBusy(false);
  }catch(e:any){if(e.name!=='AbortError'&&id===serial){clear();renderDevice([]);$('notice').textContent=e.message;setBusy(false)}}
}

/* ---------- eventos ---------- */
$<HTMLSelectElement>('device').onchange=e=>{device=(e.target as HTMLSelectElement).value;load()};
$('apply').onclick=()=>{from=Date.parse($<HTMLInputElement>('from').value)/1000;to=Date.parse($<HTMLInputElement>('to').value)/1000;if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from){$('notice').textContent='Intervalo inválido';return}base=[from,to];load()};
$('reset').onclick=()=>{[from,to]=base;dates();load()};
$('refresh').onclick=()=>load();
$('theme').onclick=()=>{const light=document.body.classList.toggle('light');try{localStorage.setItem('visar-theme',light?'light':'dark')}catch{}load()};
let timer:number;window.addEventListener('resize',()=>{clearTimeout(timer);timer=window.setTimeout(()=>plots.forEach(p=>p.setSize({width:Math.max(240,p.root.parentElement!.clientWidth),height:245})),120)});
$<HTMLInputElement>('filter').oninput=()=>buttons();
buttons();$<HTMLSelectElement>('device').disabled=true;dates();$('title').textContent=groups[group];
fetch('/api/info').then(r=>r.json()).then(d=>{$('status').textContent=d.demo?'Datos de demostración':`${d.files} archivos SAR disponibles`}).catch(()=>{$('status').textContent='Backend no disponible'});
load();
