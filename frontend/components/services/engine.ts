// @ts-nocheck
// Moteur des écrans « services » (groupes, files, SVI, boîtes, sons, utilisateurs,
// numéros, plan d'appel, horaires) : brouillon, liens entre services, glisser-
// déposer, différences avec la version publiée, vérifications.
// Porté de la maquette Version Phénix (src/svc.js) avec le même modèle de données
// que l'API (backend/src/config/config.types.ts). Non typé : à typer au prochain lot.
import { repli } from '@/lib/repli';
import { userLineDiff, userLineErrors, userLineVM } from '@/lib/user-line';
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
function fh(x){if(x===24)return '24 h';const H=Math.floor(x),M=Math.round((x-H)*60);return H+' h'+(M?' '+pad(M):'');}
function norm(v){return String(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
export function hueOf(n){let h=0;for(const ch of String(n))h=(h*31+ch.charCodeAt(0))%997;return 'h'+(h%8);}
export function iniOf(n){return String(n).split(/\s+/).filter(x=>x&&x!=='Dr'&&x!=='Me').map(x=>x.charAt(0)).join('').slice(0,2).toUpperCase()||'?';}

// Boîte personnelle d'un utilisateur : « v12 » quand elle vient de Wazo, « vu… » tant qu'elle n'est que dans le brouillon.
const persoVm=(C,k)=>(C.vm||[]).find(v=>v.id==='vu'+k||(v.kind==='perso'&&(v.owners||[])[0]===k));

export function buildServices(env: any, s: any, setState: any): any {
  const cv = env.cv, U = env.U, wz = env.wz;
    /* ===== Services : données, liens entre services et fiches d'édition ===== */
    const CID=cv.id,J=o=>JSON.parse(JSON.stringify(o));
    const SV0=env.PUBC;
    const SV=J(s.draft||SV0);SV.snd=J(SV0.snd);SV.users=SV0.users;
    const put=fn=>setState(st=>{const d=J(st.draft||SV0);fn(d);d.snd=J(SV0.snd);d.users=SV0.users;env.persist(d);return {draft:d};});
    const UX=U.filter(u=>SV.hid.indexOf(u.key)<0).map(u=>{const o=SV.uo[u.key]||{};const w=o.who||u.who;return Object.assign({},u,{who:w,ini:iniOf(w),hue:hueOf(w),ext:o.ext||u.ext});})
      .concat(SV.xu.filter(x=>!U.some(u=>u.key===x.key)).map(x=>({key:x.key,who:x.who,ext:x.ext,ini:iniOf(x.who),hue:hueOf(x.who),model:'Sans poste pour l’instant',st:'off',rowCls:'',site:'',isNew:true})));
    const uBy=k=>UX.find(u=>u.key===k),byId=(t,id)=>(SV[t]||[]).find(x=>x.id===id);
    const DT={raw:['Réglage Wazo','t-ext'],grp:['Groupe','t-route'],files:['File d’attente','t-route'],svi:['SVI','t-svc'],user:['Utilisateur','t-user'],vm:['Boîte vocale','t-svc'],snd:['Annonce','t-svc'],ext:['Numéro externe','t-ext'],hang:['Raccrocher','t-sec'],dir:['Annuaire vocal','t-svc'],plan:['Plan d’appel','t-route']};
    const TYS=Object.keys(DT);
    const dl=d=>{if(!d)return 'Non attribué';const x=d.id?(d.t==='user'?uBy(d.id):byId(d.t,d.id)):null;
      const pf=(p,n)=>norm(n).indexOf(norm(p))===0?n:p+' '+n;
      switch(d.t){case 'grp':return x?pf('Groupe',x.name):'Groupe supprimé';case 'files':return x?pf('File',x.name):'File supprimée';case 'svi':return x?pf('SVI',x.name):'SVI supprimé';
        case 'user':return x?x.who:'Utilisateur retiré';case 'vm':return x?x.name:'Boîte supprimée';case 'snd':return x?'Annonce '+x.name:'Annonce supprimée';
        case 'raw':return d.label||'Destination Wazo';case 'ext':return d.num?'Vers le '+d.num:'Numéro à saisir';case 'hang':return 'Raccrocher';case 'dir':return 'Annuaire vocal';case 'plan':return 'Plan d’appel « Bureaux »';}return '';};
    const dtc=d=>d?DT[d.t][1]:'t-sec',dty=d=>d?DT[d.t][0]:'À choisir';
    const isT=d=>{const o={};TYS.forEach(t=>{o[t]=!!d&&d.t===t;});o.none=!d;return o;};
    const mohL=id=>{const x=byId('snd',id);return x?x.name:'Sonnerie classique';};
    const STRAT={all:'Tous en même temps',rr:'Chacun son tour',seq:'Dans l’ordre',rand:'Au hasard',long:'Libre depuis le plus longtemps',few:'Celui qui a pris le moins d’appels'};
    /* emplacements où l'on choisit une destination */
    const slots=D=>{const o=[];
      D.grp.forEach(g=>o.push({l:'Groupe '+g.name+', si personne ne répond',own:['grp',g.id,'over'],get:()=>g.over,set:v=>{g.over=v;}}));
      D.files.forEach(q=>o.push({l:'File '+q.name+', si personne ne prend',own:['files',q.id,'over'],get:()=>q.over,set:v=>{q.over=v;}}));
      D.svi.forEach(i=>{i.keys.forEach(k=>o.push({l:'SVI '+i.name+', touche '+k.k,own:['svi',i.id,'k:'+k.k],get:()=>k.d,set:v=>{k.d=v;}}));
        o.push({l:'SVI '+i.name+', rien n’est tapé',own:['svi',i.id,'timeout'],get:()=>i.timeout,set:v=>{i.timeout=v;}});
        o.push({l:'SVI '+i.name+', erreur de saisie',own:['svi',i.id,'invalid'],get:()=>i.invalid,set:v=>{i.invalid=v;}});});
      D.nums.forEach(n=>o.push({l:'Numéro '+n.num,own:['nums',n.id],get:()=>n.d,set:v=>{n.d=v;}}));
      o.push({l:'Plan d’appel, quand c’est ouvert',own:['plan','open'],get:()=>D.plan.open,set:v=>{D.plan.open=v;}});
      o.push({l:'Plan d’appel, quand c’est fermé',own:['plan','closed'],get:()=>D.plan.closed,set:v=>{D.plan.closed=v;}});
      Object.keys(D.uo).forEach(k=>{const u=D.uo[k];if(u.fwd)o.push({l:'Renvoi de '+((uBy(k)||{}).who||'un utilisateur'),own:['user',k,'fwd'],get:()=>u.fwd,set:v=>{u.fwd=v;}});});
      return o;};
    /* liens qui ne sont pas des destinations : boîte d'un groupe, musique, membres */
    const links=D=>{const o=[];
      D.grp.forEach(g=>{if(g.vm)o.push({t:'vm',id:g.vm,l:'Groupe '+g.name+', boîte vocale du groupe',own:['grp',g.id],un:()=>{g.vm='';}});
        if(g.moh)o.push({t:'snd',id:g.moh,l:'Groupe '+g.name+', musique d’attente',own:['grp',g.id],un:()=>{g.moh='';}});
        g.members.forEach(k=>o.push({t:'user',id:k,l:'Membre du groupe '+g.name,own:['grp',g.id],un:()=>{g.members=g.members.filter(x=>x!==k);}}));});
      D.files.forEach(q=>{if(q.moh)o.push({t:'snd',id:q.moh,l:'File '+q.name+', musique d’attente',own:['files',q.id],un:()=>{q.moh='';}});
        q.agents.forEach(k=>o.push({t:'user',id:k,l:'Agent de la file '+q.name,own:['files',q.id],un:()=>{q.agents=q.agents.filter(x=>x!==k);}}));});
      D.svi.forEach(i=>{if(i.greet)o.push({t:'snd',id:i.greet,l:'SVI '+i.name+', annonce d’accueil',own:['svi',i.id],un:()=>{i.greet='';}});});
      D.vm.forEach(v=>{if(v.greet)o.push({t:'snd',id:v.greet,l:'Boîte '+v.name+', annonce jouée',own:['vm',v.id],un:()=>{v.greet='';}});
        if(v.kind==='grp')v.owners.forEach(k=>o.push({t:'user',id:k,l:'Consulte la boîte '+v.name,own:['vm',v.id],un:()=>{v.owners=v.owners.filter(x=>x!==k);}}));});
      return o;};
    const goOwn=own=>{if(own[0]==='nums')setState({ed:null,tab:'nums',ne:own[1]});else if(own[0]==='plan')setState(st=>({ed:null,tab:'plan',view:'sch',pb:own[1],psel:'plan::'+own[1],pv:st.pv==='sim'?'sch':st.pv,dpt:''}));else openEd(own[0],own[1],own[2]||'');};
    const refsOf=(t,id)=>slots(SV).filter(x=>{const d=x.get();return d&&d.t===t&&d.id===id;}).map(x=>({l:x.l,kind:'Destination',go:()=>goOwn(x.own)}))
      .concat(links(SV).filter(x=>x.t===t&&x.id===id).map(x=>({l:x.l,kind:'Lien',go:()=>goOwn(x.own)})));
    const purge=(D,t,id)=>{const fb=repli(D,t,id);
      slots(D).forEach(x=>{const d=x.get();if(d&&d.t===t&&d.id===id)x.set(J(fb));});
      links(D).forEach(x=>{if(x.t===t&&x.id===id)x.un();});
      if(t==='user'){if(D.xu.find(x=>x.key===id))D.xu=D.xu.filter(x=>x.key!==id);else D.hid.push(id);const pv=persoVm(D,id);if(pv)D.vm=D.vm.filter(v=>v!==pv);delete D.uo[id];}
      else D[t]=D[t].filter(x=>x.id!==id);};
    const extOwners=()=>[].concat(UX.map(u=>({ext:String(u.ext),l:u.who,t:'user',id:u.key})),SV.grp.map(x=>({ext:String(x.ext),l:'Groupe '+x.name,t:'grp',id:x.id})),SV.files.map(x=>({ext:String(x.ext),l:'File '+x.name,t:'files',id:x.id})));
    const usedExt=()=>[].concat(UX.map(u=>String(u.ext)),SV.grp.map(x=>String(x.ext)),SV.files.map(x=>String(x.ext)));
    // Valeurs de création venues du serveur (page Admin) ; numéros d'urgence jamais proposés.
    const N0=env.defaults.first,NG=env.defaults.grp,NF=env.defaults.files;
    const SOS=['15','17','18','112','114','115','116000','116117','119','191','196','197'];
    const overD=()=>{return env.defaults.over==='vm'?repli(SV):{t:'hang'};};
    const freeExt=from=>{let n=from;const u=usedExt().concat(SOS);while(u.indexOf(String(n))>=0)n++;return String(n);};
    const nid=t=>'new-'+t+'-'+Math.random().toString(36).slice(2,8);
    const NAMES={grp:'Groupe',files:'File',svi:'SVI',vm:'Boîte vocale',snd:'Son',user:'Utilisateur'};
    const nameOf=(t,x)=>t==='user'?x.who:x.name;
    /* ---------- marqueur de ce qui vient de changer ---------- */
    const FR=s.fresh||'',fr=k=>FR===k?'fresh':'';
    const mark=k=>{const n=Date.now()+Math.random();setState({fresh:k,freshN:n});setTimeout(()=>setState(st=>st.freshN===n?{fresh:''}:null),1600);};
    /* ---------- glisser-déposer ---------- */
    const DG=s.dg||null,DH=s.dh||'';
    const sndK=id=>(byId('snd',id)||{}).kind;
    const isDest=g=>!!g&&(['grp','files','svi','user','vm'].indexOf(g.k)>=0||(g.k==='snd'&&sndK(g.id)==='ann'));
    const gD=g=>({t:g.k,id:g.id});
    const nmK=g=>g.k==='user'?((uBy(g.id)||{}).who||''):dl(gD(g));
    const putU=(label,fn,fk)=>{setState(st=>{const prev=J(st.draft||SV0);const d=J(prev);fn(d);d.snd=J(SV0.snd);d.users=SV0.users;env.persist(d);const n=((st.undo||{}).n||0)+1;return {draft:d,undo:{d:prev,l:label,n:n,cid:CID}};});
      if(fk)mark(fk);env.log(label,CID);setTimeout(()=>setState(st=>st.undo&&Date.now()-(st.undoT||0)>6500?{undo:null}:null),7000);setState({undoT:Date.now()});};
    const dz=(z,ok,act,tip)=>{const k=!!DG&&!!ok(DG);return {cls:(DG?(k?'dz-ok':'dz-no'):'')+(k&&DH===z?' dz-hot':'')+(s.dpop===z?' dz-pop':''),tip:k&&tip?tip(DG):'',
      over:e=>{if(!k)return;e.preventDefault();e.stopPropagation();try{e.dataTransfer.dropEffect=DG.from?'move':'copy';}catch(x){}if(DH!==z)setState({dh:z});},
      leave:e=>{if(DH===z&&!(e.relatedTarget&&e.currentTarget.contains(e.relatedTarget)))setState({dh:''});},
      drop:e=>{if(!k)return;e.preventDefault();e.stopPropagation();const g=DG;setState({dg:null,dh:'',dpop:z});act(g);setTimeout(()=>setState(st=>st.dpop===z?{dpop:''}:null),750);}};};
    const src=(item,label)=>{const same=!!DG&&DG.k===item.k&&DG.id===item.id&&JSON.stringify(DG.from||null)===JSON.stringify(item.from||null);
      return {cls:same?'dg-src':'',start:e=>{try{e.dataTransfer.setData('text/plain',label);e.dataTransfer.effectAllowed='copyMove';}catch(x){}setTimeout(()=>setState({dg:item,dh:''}),0);},
        end:()=>setTimeout(()=>setState({dg:null,dh:''}),0)};};
    const setDest=(own,v,label,fk)=>putU(label,D=>{const sl=slots(D).find(x=>x.own[0]===own[0]&&x.own[1]===own[1]&&(own[2]===undefined||x.own[2]===own[2]));if(sl)sl.set(v);},fk);
    const tipDest=g=>'Envoyer vers '+nmK(g);
    const cardZ=(t,x)=>dz('c:'+t+':'+x.id,g=>{if(t==='svi')return g.k==='snd'&&sndK(g.id)==='ann';
        if(g.k==='user'){const L2=t==='grp'?x.members:x.agents;return L2.indexOf(g.id)<0;}
        if(g.k==='snd')return sndK(g.id)==='moh'&&t!=='svi';if(g.k==='vm'&&t==='grp')return (byId('vm',g.id)||{}).kind==='grp';return false;},
      g=>{const nm=x.name;if(g.k==='user'){const who=nmK(g);const mv=g.from&&g.from.t===t&&g.from.id!==x.id;const fromE=mv?byId(t,g.from.id):null;
          putU(mv?who+' passe de '+fromE.name+' à '+nm:who+(t==='grp'?' ajouté au groupe ':' ajouté à la file ')+nm,D=>{const y=D[t].find(e=>e.id===x.id);const f=t==='grp'?'members':'agents';y[f].push(g.id);if(mv){const z=D[t].find(e=>e.id===g.from.id);if(z)z[f]=z[f].filter(k=>k!==g.id);}},'m:'+x.id+':'+g.id);}
        else if(g.k==='vm')putU('Boîte du groupe '+nm+' : '+nmK(g),D=>{D.grp.find(e=>e.id===x.id).vm=g.id;},'c:'+x.id+':vm');
        else if(t==='svi')putU('Annonce d’accueil du SVI '+nm+' : '+(byId('snd',g.id)||{}).name,D=>{D.svi.find(e=>e.id===x.id).greet=g.id;},'c:'+x.id+':greet');
        else putU('Musique d’attente de '+nm+' : '+(byId('snd',g.id)||{}).name,D=>{D[t].find(e=>e.id===x.id).moh=g.id;},'c:'+x.id+':moh');},
      g=>g.k==='user'?(g.from&&g.from.t===t?'Déplacer ici':'Ajouter '+nmK(g)):g.k==='vm'?'Boîte du groupe':g.k==='snd'?(t==='svi'?'Annonce d’accueil':'Musique d’attente'):'');
    const ordZ=(t,x,key)=>dz('r:'+t+':'+x.id+':'+key,g=>g.k==='user'&&!!g.from&&g.from.t===t&&g.from.id===x.id&&g.id!==key,
      g=>putU('Ordre de sonnerie modifié dans '+x.name,D=>{const y=D[t].find(e=>e.id===x.id);const f=t==='grp'?'members':'agents';const a=y[f].filter(k=>k!==g.id);a.splice(a.indexOf(key),0,g.id);y[f]=a;},'m:'+x.id+':'+g.id),()=>'Placer avant');
    const trashZ=dz('x',g=>!!g.from&&(g.from.t==='grp'||g.from.t==='files'),g=>{const x=byId(g.from.t,g.from.id);putU(nmK(g)+' retiré '+(g.from.t==='grp'?'du groupe ':'de la file ')+x.name,D=>{const y=D[g.from.t].find(e=>e.id===g.from.id);const f=g.from.t==='grp'?'members':'agents';y[f]=y[f].filter(k=>k!==g.id);});});
    const PALT=[['user','Personnes'],['grp','Groupes'],['files','Files'],['svi','SVI'],['vm','Boîtes vocales'],['snd','Sons']];
    const palTab=s.pal||(['grp','files','users'].indexOf(s.tab)>=0?'user':'grp');
    const palItems={user:UX.map(u=>({k:'user',id:u.key,l:u.who,sub:'Poste '+u.ext,ini:u.ini,hue:u.hue})),grp:SV.grp.map(x=>({k:'grp',id:x.id,l:x.name,sub:'Groupe · '+x.ext})),files:SV.files.map(x=>({k:'files',id:x.id,l:x.name,sub:'File · '+x.ext})),
      svi:SV.svi.map(x=>({k:'svi',id:x.id,l:x.name,sub:'SVI · '+x.ext})),vm:SV.vm.map(x=>({k:'vm',id:x.id,l:x.name,sub:x.kind==='grp'?'Boîte partagée':'Boîte personnelle'})),snd:SV.snd.map(x=>({k:'snd',id:x.id,l:x.name,sub:x.kind==='moh'?'Musique d’attente':'Annonce'}))};
    const PAL={tabs:PALT.map(p=>({l:p[1],cls:palTab===p[0]?'on':'',cur:palTab===p[0]?'true':'false',pick:()=>setState({pal:p[0]})})),
      lists:(()=>{const o={};PALT.forEach(p=>{o[p[0]]=(palItems[p[0]]||[]).map(it=>Object.assign({},it,{isU:it.k==='user',noU:it.k!=='user',s:src({k:it.k,id:it.id,from:null},it.l)}));});return o;})(),
      is:(()=>{const o={};PALT.forEach(p=>{o[p[0]]=palTab===p[0];});return o;})(),
      hint:!DG?'Glisse un élément sur le schéma pour le relier.':
        DG.k==='user'?(DG.from?'Dépose sur un autre groupe pour le déplacer, sur un collègue pour changer l’ordre, ou dans la corbeille pour le retirer.':'Dépose sur un groupe ou une file pour l’ajouter, ou sur une destination pour y envoyer les appels.'):
        DG.k==='snd'?(sndK(DG.id)==='moh'?'Dépose sur un groupe ou une file : ce sera sa musique d’attente.':'Dépose sur un SVI pour son annonce d’accueil, ou sur une destination.'):
        DG.k==='vm'?'Dépose sur un groupe pour en faire sa boîte, ou sur « Ensuite », une touche, une branche, un numéro.':'Dépose sur « Ensuite », une touche de SVI, une branche du plan ou un numéro.',
      dragging:!!DG,cls:DG?'on':''};
    /* ---------- brouillon : différences avec la version publiée ---------- */
    /* clés triées : un brouillon relu en base a ses clés dans un autre ordre, ce n'est pas un changement */
    const KS=o=>JSON.stringify(o,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort((x,y)=>x[0]<y[0]?-1:1)):v);
    const PUB=J(SV0);
    const FL={name:1,ext:1,strat:1,ring:1,max:1,members:1,agents:1,owners:1,vm:1,moh:1,over:1,keys:1,timeout:1,invalid:1,greet:1,kind:1,mail:1,pos:1,dur:1};
    const whoK=k=>(uBy(k)||{}).who||((PUB.xu.find(x=>x.key===k)||{}).who)||'?';
    const fdesc=(o,x)=>{const out=[];Object.keys(FL).forEach(f=>{if(KS(o[f])===KS(x[f]))return;
        if(f==='name')out.push('renommé en « '+x.name+' »');else if(f==='ring')out.push('sonnerie '+o.ring+' s, puis '+x.ring+' s');else if(f==='max')out.push('attente '+o.max+' min, puis '+x.max+' min');
        else if(f==='ext')out.push('numéro '+o.ext+', puis '+x.ext);else if(f==='strat')out.push('stratégie « '+STRAT[x.strat].toLowerCase()+' »');
        else if(f==='members'||f==='agents'||f==='owners'){x[f].filter(k=>o[f].indexOf(k)<0).forEach(k=>out.push('ajout de '+whoK(k)));o[f].filter(k=>x[f].indexOf(k)<0).forEach(k=>out.push('retrait de '+whoK(k)));
          if(!out.length&&KS(o[f])!==KS(x[f]))out.push('ordre de sonnerie');}
        else if(f==='over'||f==='timeout'||f==='invalid')out.push({over:'ensuite',timeout:'rien tapé',invalid:'erreurs'}[f]+' : '+dl(x[f]));
        else if(f==='vm')out.push('boîte du groupe : '+(x.vm?((byId('vm',x.vm)||{}).name||''):'aucune'));else if(f==='moh')out.push('musique : '+mohL(x.moh));
        else if(f==='greet')out.push('annonce : '+(x.greet?((byId('snd',x.greet)||{}).name||''):'standard'));else if(f==='keys')out.push('touches '+x.keys.map(k=>k.k).join(', '));
        else out.push({kind:'type',mail:'copie e-mail',pos:'annonce de position',dur:'fichier'}[f]+' modifié');});
      if(!out.length)out.push('options modifiées');
      return out.slice(0,3).join(', ')+(out.length>3?' et '+(out.length-3)+' autre'+(out.length>4?'s':''):'');};
    const DIFF=[];const CHG={};
    const dItem=(k,key,l,go,rev)=>{DIFF.push({k:k,cls:{'+':'add','~':'mod','-':'del'}[k],l:l,go:go||(()=>{}),canGo:!!go,rev:()=>{put(rev);mark('');env.say('Changement annulé : '+l);}});CHG[key]=1;};
    ['grp','files','svi','vm','snd'].forEach(t=>{const A=PUB[t],B=SV[t];
      B.forEach(x=>{const o=A.find(y=>y.id===x.id);if(t==='vm'&&x.kind==='perso'&&(!o||KS(Object.assign({},o,{name:x.name,ext:x.ext}))===KS(x)))return;
        if(!o)dItem('+',t+':'+x.id,'Ajout : '+NAMES[t]+' « '+x.name+' »',()=>openEd(t,x.id),D=>purge(D,t,x.id));
        else if(KS(o)!==KS(x))dItem('~',t+':'+x.id,NAMES[t]+' '+x.name+' : '+fdesc(o,x),()=>openEd(t,x.id),D=>{D[t]=D[t].map(y=>y.id===x.id?J(o):y);});});
      A.forEach(o=>{if(!B.find(y=>y.id===o.id)&&!(t==='vm'&&o.kind==='perso'))dItem('-',t+':'+o.id,'Suppression : '+NAMES[t]+' « '+o.name+' »',null,D=>{D[t].push(J(o));});});});
    SV.nums.forEach(n=>{const o=PUB.nums.find(y=>y.id===n.id);if(!o)dItem('+','nums:'+n.id,'Numéro '+n.num+' ajouté, arrive sur '+dl(n.d),()=>setState({tab:'nums',ne:n.id}),D=>{D.nums=D.nums.filter(y=>y.id!==n.id);});
      else if(KS(o.d)!==KS(n.d))dItem('~','nums:'+n.id,'Numéro '+n.num+' : arrive sur '+dl(n.d),()=>setState({tab:'nums',ne:n.id}),D=>{const y=D.nums.find(z=>z.id===n.id);if(y)y.d=J(o.d);});});
    PUB.nums.forEach(o=>{if(!SV.nums.find(y=>y.id===o.id))dItem('-','nums:'+o.id,'Numéro '+o.num+' rendu à l’opérateur',null,D=>{D.nums.push(J(o));});});
    ['open','closed'].forEach(b=>{if(KS(PUB.plan[b])!==KS(SV.plan[b]))dItem('~','plan:'+b,'Plan d’appel, quand c’est '+(b==='open'?'ouvert':'fermé')+' : '+dl(SV.plan[b]),()=>setState({tab:'plan'}),D=>{D.plan[b]=J(PUB.plan[b]);});});
    SV.xu.forEach(x=>{if(!PUB.xu.find(y=>y.key===x.key))dItem('+','user:'+x.key,'Ajout : utilisateur « '+x.who+' »',()=>openEd('user',x.key),D=>purge(D,'user',x.key));});
    SV.hid.forEach(k=>{if(PUB.hid.indexOf(k)<0)dItem('-','user:'+k,'Retrait : utilisateur '+((U.find(u=>u.key===k)||{}).who||''),null,D=>{D.hid=D.hid.filter(x=>x!==k);const o=persoVm(PUB,k);if(o&&!persoVm(D,k))D.vm.push(J(o));});});
    PUB.xu.forEach(x=>{if(!SV.xu.find(y=>y.key===x.key))dItem('-','user:'+x.key,'Retrait : utilisateur « '+x.who+' »',null,D=>{D.xu.push(J(x));});});
    Object.keys(Object.assign({},PUB.uo,SV.uo)).forEach(k=>{const a=PUB.uo[k]||{},b=SV.uo[k]||{};if(KS(a)===KS(b)||CHG['user:'+k])return;const ch=[];
      if((a.who||'')!==(b.who||''))ch.push('renommé en « '+(b.who||whoK(k))+' »');if((a.ext||'')!==(b.ext||''))ch.push('poste '+(b.ext||''));if(KS(a.fwd||null)!==KS(b.fwd||null))ch.push('renvoi : '+(b.fwd?dl(b.fwd):'aucun'));ch.push(...userLineDiff(a,b));
      const oldW=(PUB.uo[k]||{}).who||(U.find(u=>u.key===k)||{}).who||whoK(k);if(ch.length)dItem('~','user:'+k,oldW+' : '+ch.join(', '),()=>openEd('user',k),D=>{if(PUB.uo[k])D.uo[k]=J(PUB.uo[k]);else delete D.uo[k];const o=persoVm(PUB,k),v=persoVm(D,k);if(o&&v&&v.id===o.id){v.name=o.name;v.ext=o.ext;}});});
    SV.vm.forEach(v=>{if(v.kind==='perso'&&v.owners[0]){const o=PUB.vm.find(y=>y.id===v.id);if(!o&&!SV.xu.find(u=>u.key===v.owners[0]))dItem('~','user:'+v.owners[0],whoK(v.owners[0])+' : messagerie personnelle activée',()=>openEd('user',v.owners[0]),D=>purge(D,'vm',v.id));}});
    PUB.vm.forEach(o=>{if(o.kind==='perso'&&!SV.vm.find(y=>y.id===o.id)&&o.owners[0]&&!SV.hid.includes(o.owners[0]))dItem('~','user:'+o.owners[0],whoK(o.owners[0])+' : messagerie personnelle retirée',()=>openEd('user',o.owners[0]),D=>{D.vm.push(J(o));});});
    const DNL=['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'];
    (SV.hor||[]).forEach(h=>{const o=(PUB.hor||[]).find(y=>y.id===h.id);const goH=()=>setState({tab:'hor',hid2:h.id});
      if(!o){dItem('+','hor:'+h.id,'Ajout : horaires « '+h.name+' »',goH,D=>{D.hor=D.hor.filter(y=>y.id!==h.id);if(D.plan.hor===h.id)D.plan.hor=PUB.plan.hor||'h1';});return;}
      if(KS(o)===KS(h))return;const ch=[];
      h.days.forEach((b,i)=>{if(KS(b)!==KS(o.days[i]))ch.push(DNL[i]+(b.length?' '+b.map(x=>fh(x[0])+' à '+fh(x[1])).join(' et '):' fermé'));});
      if(o.name!==h.name)ch.push('renommé en « '+h.name+' »');if(KS(o.hol)!==KS(h.hol))ch.push('jours fériés');if(KS(o.exc)!==KS(h.exc))ch.push('fermetures exceptionnelles');if((h.wzx||[]).length)ch.push('période réglée dans Wazo retirée');
      if(!ch.length)return;
      dItem('~','hor:'+h.id,'Horaires '+o.name+' : '+ch.slice(0,3).join(', ')+(ch.length>3?' et '+(ch.length-3)+' autre'+(ch.length>4?'s':''):''),goH,D=>{D.hor=D.hor.map(y=>y.id===h.id?J(o):y);});});
    (PUB.hor||[]).forEach(o=>{if(!(SV.hor||[]).find(y=>y.id===o.id))dItem('-','hor:'+o.id,'Suppression : horaires « '+o.name+' »',null,D=>{D.hor.push(J(o));});});
    if((PUB.plan.hor||'h1')!==(SV.plan.hor||'h1'))dItem('~','plan:hor','Plan d’appel : suit les horaires « '+((SV.hor.find(h=>h.id===SV.plan.hor)||{}).name||'')+' »',()=>setState({tab:'plan'}),D=>{D.plan.hor=PUB.plan.hor||'h1';});
    /* téléphones et touches reçus de Synapse : posés par la publication, sans réglage à montrer ici */
    (env.extra||[]).forEach(l=>DIFF.push({k:'~',cls:'mod',l:l,go:()=>{},canGo:false,rev:null}));
    /* une personne compte comme modifiée aussi quand sa propre boîte vocale l'est */
    const chgOf=(t,id)=>{if(CHG[t+':'+id])return 1;const v=t==='user'?persoVm(SV,id):null;return v?CHG['vm:'+v.id]:0;};
    /* ---------- fiche d'édition ---------- */
    const ED=s.ed||null;
    const NEWD={grp:()=>({name:'Nouveau groupe',ext:freeExt(N0.grp),strat:NG.strat,ring:NG.ring,members:[],vm:'',moh:'',over:overD()}),
      files:()=>({name:'Nouvelle file',ext:freeExt(N0.files),strat:NF.strat,max:NF.max,pos:NF.pos,moh:'',agents:[],over:overD()}),
      svi:()=>({name:'Nouveau menu',ext:freeExt(N0.svi),greet:'',keys:[{k:'1',d:SV.grp[0]?{t:'grp',id:SV.grp[0].id}:{t:'dir'}}],timeout:overD(),invalid:overD()}),
      vm:()=>({name:'Nouvelle boîte',kind:'grp',ext:freeExt(8600),owners:[],mail:false,email:'',greet:''}),
      snd:()=>({name:'Nouveau son',kind:'ann',dur:'0 s'})};
    const draftOf=(t,id)=>{if(t==='user'){const u=uBy(id);if(!u)return null;return {who:u.who,ext:u.ext,vm:!!persoVm(SV,id),fwd:(SV.uo[id]||{}).fwd||null,groups:SV.grp.filter(g=>g.members.indexOf(id)>=0).map(g=>g.id),files:SV.files.filter(q=>q.agents.indexOf(id)>=0).map(q=>q.id)};}
      return byId(t,id)||null;};
    const applyUser=(D,k,p)=>{const xu=D.xu.find(x=>x.key===k);const was=xu||Object.assign({},uBy(k),D.uo[k]||{});const w0=was.who,e0=String(was.ext||'');
      if(p.who!==undefined||p.ext!==undefined){if(xu){if(p.who!==undefined)xu.who=p.who;if(p.ext!==undefined)xu.ext=p.ext;}else{D.uo[k]=Object.assign({},D.uo[k]||{});if(p.who!==undefined)D.uo[k].who=p.who;if(p.ext!==undefined)D.uo[k].ext=p.ext;}
        /* la boîte suit le nom et le numéro, sauf si on lui en a donné d'autres */const hv=persoVm(D,k);if(hv){if(p.who!==undefined&&hv.name===w0)hv.name=p.who;if(p.ext!==undefined&&String(hv.ext)===e0)hv.ext=p.ext;}}
      if(p.fwd!==undefined)D.uo[k]=Object.assign({},D.uo[k]||{},{fwd:p.fwd});
      ['cid','email','mob'].forEach(f=>{if(p[f]!==undefined)D.uo[k]=Object.assign({},D.uo[k]||{},{[f]:p[f]});});
      if(p.groups)D.grp.forEach(g=>{const a=p.groups.indexOf(g.id)>=0,h=g.members.indexOf(k)>=0;if(a&&!h)g.members.push(k);if(!a&&h)g.members=g.members.filter(x=>x!==k);});
      if(p.files)D.files.forEach(q=>{const a=p.files.indexOf(q.id)>=0,h=q.agents.indexOf(k)>=0;if(a&&!h)q.agents.push(k);if(!a&&h)q.agents=q.agents.filter(x=>x!==k);});
      if(p.vm!==undefined){const hv=persoVm(D,k),old=persoVm(PUB,k);const u=xu||{};const nm2=(D.uo[k]||{}).who||u.who||((uBy(k)||{}).who)||'';const ex2=(D.uo[k]||{}).ext||u.ext||((uBy(k)||{}).ext)||'';
        if(p.vm&&!hv)D.vm.push(old?J(old):{id:'vu'+k,name:nm2,kind:'perso',ext:ex2,owners:[k],mail:true,greet:''});if(!p.vm&&hv)purge(D,'vm',hv.id);}};
    const closeEd=()=>{setX({closing:1});setTimeout(()=>setState({ed:null,dpt:''}),260);};
    const openEd=(t,id,dpf,del)=>{if(!draftOf(t,id))return;setState({ed:{t:t,id:id,dpf:dpf||'',del:del?1:0},dpt:''});};
    const newEd=t=>{if(t==='user'){const k='new-u-'+Math.random().toString(36).slice(2,8);const ex=freeExt(N0.user);put(D=>{D.xu.push({key:k,who:'Nouvel utilisateur',ext:ex});D.vm.push({id:'vu'+k,name:'Nouvel utilisateur',kind:'perso',ext:ex,owners:[k],mail:true,greet:''});});
        mark('e:'+k);setState({ed:{t:'user',id:k,dpf:'',del:0,nw:1},dpt:''});return;}
      const id=nid(t);const base=NEWD[t]();put(D=>{D[t].push(Object.assign({id:id},base));});mark('e:'+id);setState({ed:{t:t,id:id,dpf:'',del:0,nw:1},dpt:''});};
    const setD=p=>{if(!ED)return;const t=ED.t,id=ED.id;put(D=>{if(t==='user')applyUser(D,id,p);else{const x=D[t].find(e=>e.id===id);if(x)Object.assign(x,J(p));}});};
    const setX=p=>setState(st=>st.ed?{ed:Object.assign({},st.ed,p)}:null);
    const getF=(d,f)=>f.indexOf('k:')===0?(d.keys.find(k=>k.k===f.slice(2))||{}).d:d[f];
    const setF=(f,v)=>{const d=draftOf(ED.t,ED.id);if(!d)return;if(f.indexOf('k:')===0){const kk=f.slice(2);setD({keys:d.keys.map(k=>k.k===kk?{k:kk,d:v}:k)});}else setD({[f]:v});};
    const quickNew=t=>{const id=nid(t);const n=(SV[t]||[]).length+1;const base={grp:{name:'Groupe '+n,ext:freeExt(N0.grp),strat:NG.strat,ring:NG.ring,members:[],vm:'',moh:'',over:overD()},files:{name:'File '+n,ext:freeExt(N0.files),strat:NF.strat,max:NF.max,pos:NF.pos,moh:'',agents:[],over:overD()},svi:{name:'Menu '+n,ext:freeExt(N0.svi),greet:'',keys:[],timeout:overD(),invalid:overD()},vm:{name:'Boîte '+n,kind:'grp',ext:'*'+freeExt(N0.grp),owners:[],mail:true,greet:''}}[t];
      put(D=>{D[t].push(Object.assign({id:id},base));});mark('e:'+id);env.log('Créé : '+NAMES[t]+' '+base.name,CID);env.say('Créé : '+NAMES[t]+' '+base.name+', renommable dans sa fiche');return id;};
    const ALLOW={over:['vm','files','grp','svi','user','snd','ext','hang'],svi:['grp','files','svi','user','vm','dir','snd','ext','hang'],fwd:['vm','user','grp','files','ext','hang'],plan:['grp','files','svi','user','vm','snd','ext','hang'],nums:['plan','svi','grp','files','user','vm','ext']};
    const PK=(cur,set,allow,title)=>{const ty=(s.dpt&&allow.indexOf(s.dpt)>=0)?s.dpt:(cur&&allow.indexOf(cur.t)>=0?cur.t:allow[0]);
      const tc={},tp={},av={};TYS.forEach(t=>{av[t]=allow.indexOf(t)>=0;tc[t]=t===ty?'on':'';tp[t]=()=>setState({dpt:t});});
      const E={grp:SV.grp.map(x=>({id:x.id,l:x.name,sub:'Poste '+x.ext+' · '+x.members.length+' membre'+(x.members.length>1?'s':'')})),
        files:SV.files.map(x=>({id:x.id,l:x.name,sub:'Poste '+x.ext+' · '+x.agents.length+' agent'+(x.agents.length>1?'s':'')})),
        svi:SV.svi.map(x=>({id:x.id,l:x.name,sub:'Poste '+x.ext+' · '+x.keys.length+' touche'+(x.keys.length>1?'s':'')})),
        user:UX.map(u=>({id:u.key,l:u.who,sub:'Poste '+u.ext})),
        vm:SV.vm.map(v=>({id:v.id,l:v.name,sub:(v.kind==='grp'?'Boîte partagée':'Boîte personnelle')+' · '+v.ext})),
        snd:SV.snd.filter(x=>x.kind==='ann').map(x=>({id:x.id,l:x.name,sub:'Joue l’annonce puis raccroche · '+x.dur})),
        hang:[{id:'',l:'Raccrocher',sub:'L’appel se termine'}],dir:[{id:'',l:'Annuaire vocal',sub:'L’appelant dit un nom'}],plan:[{id:'',l:'Plan d’appel « Bureaux »',sub:'Suit les horaires d’ouverture'}],ext:[]};
      const items=(E[ty]||[]).map(x=>{const on=!!cur&&cur.t===ty&&(x.id?cur.id===x.id:true);return {l:x.l,sub:x.sub,cls:on?'on':'',cur:on?'true':'false',pick:()=>set(x.id?{t:ty,id:x.id}:{t:ty})};});
      const NL={grp:'Créer un groupe',files:'Créer une file',svi:'Créer un SVI',vm:'Créer une boîte vocale'};
      return {tc:tc,tp:tp,av:av,items:items,none:ty!=='ext'&&items.length===0,isExt:ty==='ext',extVal:cur&&cur.t==='ext'?(cur.num||''):'',setExt:e=>set({t:'ext',num:e.target.value}),
        canNew:!!NL[ty],newL:NL[ty]||'',mk:()=>{const id=quickNew(ty);set({t:ty,id:id});},cur:dl(cur),title:title};};
    const seg=(cur,opts,set)=>opts.map(o=>({l:o[1],cls:String(cur)===String(o[0])?'on':'',cur:String(cur)===String(o[0])?'true':'false',pick:()=>set(o[0])}));
    const sw=(on,tog)=>({cls:on?'on':'',a:on?'true':'false',t:tog,on:!!on});
    const ppl=(keys,rm)=>keys.map(k=>uBy(k)).filter(Boolean).map(u=>({key:u.key,who:u.who,ini:u.ini,hue:u.hue,ext:u.ext,rm:()=>rm(u.key)}));
    let edv={on:false};
    const EDD=ED?draftOf(ED.t,ED.id):null;
    if(ED&&EDD){const d=EDD,t=ED.t,nm=t==='user'?'who':'name';
      const dRow=(f,l)=>{const v=getF(d,f);const dv=f==='fwd'&&!v&&d.vm?{t:'vm',id:persoVm(SV,ED.id).id}:v;/* sans renvoi : sa messagerie, par défaut */return {f:f,l:l,dl:dv!==v?'Sa messagerie':dl(v),ty:dv!==v?'Par défaut':dty(v),tc:dtc(dv),is:isT(dv),open:ED.dpf===f,cls:ED.dpf===f?'on':'',edit:()=>setX({dpf:ED.dpf===f?'':f}),clear:()=>setF(f,null),canClear:f==='fwd'&&!!v};};
      const dests=t==='grp'?[dRow('over','Si personne ne répond')]:t==='files'?[dRow('over','Si personne ne prend l’appel')]:t==='svi'?d.keys.map(k=>Object.assign(dRow('k:'+k.k,'Touche '+k.k),{isKey:true,rmKey:()=>{setD({keys:d.keys.filter(x=>x.k!==k.k)});if(ED.dpf==='k:'+k.k)setX({dpf:''});}})).concat([dRow('timeout','Si rien n’est tapé en 5 s'),dRow('invalid','Après 3 erreurs de saisie')]):t==='user'?[dRow('fwd','Si pas de réponse en 20 s')]:[];
      dests.forEach(x=>{if(x.isKey===undefined)x.isKey=false;if(!x.rmKey)x.rmKey=()=>{};});
      const ctx=t==='svi'?'svi':t==='user'?'fwd':'over';
      const refs=ED.id?refsOf(t==='user'?'user':t,ED.id):[];
      const memK=t==='grp'?'members':t==='files'?'agents':t==='vm'?'owners':'';
      const mem=memK?ppl(d[memK],k=>setD({[memK]:d[memK].filter(x=>x!==k)})):[];
      const memOut=memK?UX.filter(u=>d[memK].indexOf(u.key)<0).map(u=>({who:u.who,ini:u.ini,hue:u.hue,add:()=>setD({[memK]:d[memK].concat([u.key])})})):[];
      mem.forEach(m=>{m.s=src({k:'user',id:m.key,from:{t:'edin'}},m.who);});memOut.forEach((m,i)=>{const u=UX.filter(x=>d[memK].indexOf(x.key)<0)[i];m.s=src({k:'user',id:u.key,from:{t:'edout'}},u.who);});
      const ezIn=dz('e:in',g=>g.k==='user'&&!!g.from&&g.from.t==='edout',g=>setD({[memK]:d[memK].concat([g.id])}),()=>'Ajouter'),ezOut=dz('e:out',g=>g.k==='user'&&!!g.from&&g.from.t==='edin',g=>setD({[memK]:d[memK].filter(k=>k!==g.id)}),()=>'Retirer');
      const label=NAMES[t]+(d[nm]?' '+d[nm]:'');
      const errs=[];if(!String(d[nm]||'').trim())errs.push('Donne-lui un nom.');
      if(t!=='snd'&&t!=='vm'&&t!=='svi'){if(!/^\d{2,6}$/.test(String(d.ext||'')))errs.push('Le numéro interne ne doit contenir que des chiffres, de 2 à 6.');
        else{const o=extOwners().filter(x=>x.ext===String(d.ext)&&!(x.t===t&&x.id===ED.id));if(o.length)errs.push('Le '+d.ext+' est aussi utilisé par '+o[0].l+'. Le '+freeExt(parseInt(d.ext,10)||100)+' est libre.');}}
      const del=()=>{if(t==='snd'){closeEd();env.removeSound(ED.id);return;}put(D=>purge(D,t,ED.id));closeEd();mark('');env.log('Supprimé : '+label,CID);env.say('Supprimé : '+label+(refs.length?', '+refs.length+' lien'+(refs.length>1?'s':'')+' redirigé'+(refs.length>1?'s':''):''));};
      const dpv=ED.dpf?PK(getF(d,ED.dpf),v=>setF(ED.dpf,v),ALLOW[ctx],(dests.find(x=>x.f===ED.dpf)||{}).l||''):null;
      const vmsG=SV.vm.filter(v=>v.kind==='grp');
      edv={on:true,t:t,isNew:!!ED.nw,af:!!ED.nw,selAll:e=>{if(ED.nw){try{e.target.select();}catch(x){}setX({nw:0});}},title:d[nm]||'Sans nom',chg:!!chgOf(t,ED.id),
        kind:NAMES[t],isGrp:t==='grp',isFiles:t==='files',isSvi:t==='svi',isVm:t==='vm',isSnd:t==='snd',isUser:t==='user',vmBox:t==='vm'&&/^v\d+$/.test(ED.id)?{cid:cv.id,vm:Number(ED.id.slice(1))}:null,uline:t==='user'?userLineVM(ED.id,SV.uo[ED.id],SV.nums,cv.num,p=>setD(p)):null,hasExt:t!=='snd'&&t!=='svi',email:d.email||'',setEmail:e=>setD({email:e.target.value}),noEmail:t==='vm'&&!!d.mail&&!/@/.test(d.email||''),hasMem:!!memK,
        memL:t==='grp'?'Membres du groupe':t==='files'?'Agents qui prennent les appels':'Personnes qui consultent la boîte',memHint:t==='vm'?'Le voyant de message s’allume sur leur poste.':t==='files'?'Ils peuvent se mettre en pause depuis leur poste avec *50.':'Leurs postes sonnent selon la stratégie choisie.',
        nameL:t==='user'?'Nom et prénom':'Nom',name:d[nm]||'',setName:e=>{if(t!=='snd')setD({[nm]:e.target.value});},extL:t==='vm'?'Numéro de la boîte':'Numéro interne',ext:d.ext||'',setExt:e=>setD({ext:e.target.value}),
        err:errs.join(' '),hasErr:errs.length>0,
        strat:seg(d.strat,t==='files'?[['long','Le plus libre'],['all','Tous'],['rr','Chacun son tour'],['few','Le moins sollicité']]:[['all','Tous en même temps'],['rr','Chacun son tour'],['seq','Dans l’ordre'],['rand','Au hasard']],v=>setD({strat:v})),
        ring:seg(d.ring,[...new Set([10,15,20,30,45,d.ring])].filter(Boolean).sort((a,b)=>a-b).map(n=>[n,n+' s']),v=>setD({ring:v})),
        max:seg(d.max,[[1,'1 min'],[2,'2 min'],[5,'5 min'],[10,'10 min'],[15,'15 min'],[30,'30 min']],v=>setD({max:v})),
        maxV:String(d.max||''),setMaxV:e=>{const v=String(e.target.value).replace(/\D/g,'');if(v==='')return;setD({max:Math.max(1,Math.min(120,parseInt(v,10)))});},
        pos:sw(!!d.pos,()=>setD({pos:!d.pos})),mail:sw(!!d.mail,()=>setD({mail:!d.mail})),uvm:sw(!!d.vm,()=>setD({vm:!d.vm})),
        mem:mem,memOut:memOut,ezIn:ezIn,ezOut:ezOut,noMem:mem.length===0,allIn:memOut.length===0,
        gvm:sw(!!d.vm,()=>setD({vm:d.vm?'':(vmsG[0]||{}).id||''})),hasGvm:t==='grp'&&!!d.vm,gvmOpts:vmsG.map(v=>({l:v.name,cls:d.vm===v.id?'on':'',cur:d.vm===v.id?'true':'false',pick:()=>setD({vm:v.id})})),
        gvmNew:()=>{const id=nid('vm');const nmv='Messagerie '+(d.name||'du groupe');const gid=ED.id;put(D=>{D.vm.push({id:id,name:nmv,kind:'grp',ext:'*'+(d.ext||'600'),owners:(d.members||[]).slice(),mail:true,greet:''});const g=D.grp.find(e=>e.id===gid);if(g)g.vm=id;});mark('c:'+gid+':vm');env.say('Boîte « '+nmv+' » créée et reliée au groupe');},
        gvmNewL:'Créer « Messagerie '+(d.name||'du groupe')+' »',
        moh:[{l:'Sonnerie classique',cls:!d.moh?'on':'',cur:!d.moh?'true':'false',pick:()=>setD({moh:''})}].concat(SV.snd.filter(x=>x.kind==='moh').map(x=>({l:x.name,cls:d.moh===x.id?'on':'',cur:d.moh===x.id?'true':'false',pick:()=>setD({moh:x.id})}))),
        greet:[{l:t==='vm'?'Annonce standard':'Aucune',cls:!d.greet?'on':'',cur:!d.greet?'true':'false',pick:()=>setD({greet:''})}].concat(SV.snd.filter(x=>x.kind==='ann').map(x=>({l:x.name,cls:d.greet===x.id?'on':'',cur:d.greet===x.id?'true':'false',pick:()=>setD({greet:x.id})}))),
        vkind:seg(d.kind,[['perso','Personnelle'],['grp','Partagée']],v=>setD({kind:v})),skind:seg(d.kind,[['moh','Musique d’attente'],['ann','Annonce']],v=>setD({kind:v})),
        sndBox:t==='snd'?{cid:cv.id,sid:ED.id,v:s.sndV||0,say:env.say,replace:f=>env.pickSound(ED.id,f)}:null,
        freeKeys:['1','2','3','4','5','6','7','8','9','0','*','#'].filter(k=>!(d.keys||[]).find(x=>x.k===k)).map(k=>({k:k,add:()=>{setD({keys:(d.keys||[]).concat([{k:k,d:null}])});setX({dpf:'k:'+k});mark('k:'+ED.id+':'+k);}})),
        ugrp:SV.grp.map(g=>({l:g.name,cls:(d.groups||[]).indexOf(g.id)>=0?'on':'',cur:(d.groups||[]).indexOf(g.id)>=0?'true':'false',t:()=>setD({groups:(d.groups||[]).indexOf(g.id)>=0?d.groups.filter(x=>x!==g.id):(d.groups||[]).concat([g.id])})})),
        ufil:SV.files.map(q=>({l:q.name,cls:(d.files||[]).indexOf(q.id)>=0?'on':'',cur:(d.files||[]).indexOf(q.id)>=0?'true':'false',t:()=>setD({files:(d.files||[]).indexOf(q.id)>=0?d.files.filter(x=>x!==q.id):(d.files||[]).concat([q.id])})})),
        dests:dests,hasDests:dests.length>0,dpOn:!!dpv,dp:dpv||{},
        refs:refs,hasRefs:refs.length>0,noRefs:refs.length===0,refsTxt:refs.length+' lien'+(refs.length>1?'s':''),
        toVmopt:()=>setState({ed:null,tab:'vmopt',vmk:Math.max(0,SV.vm.findIndex(v=>v.id===ED.id))}),
        cancel:()=>closeEd(),wcls:(ED.closing?'out':''),key:e=>{if(e.key==='Escape')closeEd();},delOff:!ED.del,stateL:errs.length?'À corriger avant de publier':chgOf(t,ED.id)?'Modifié dans le brouillon, pas encore publié':'Identique à la version publiée',stateCls:errs.length?'err':chgOf(t,ED.id)?'chg':'ok',
        dup:()=>{const nid2=dupE(t,ED.id);if(nid2)setState({ed:{t:t,id:nid2,dpf:'',del:0,nw:1}});},canDup:t!=='user'&&t!=='snd',
        canDel:!!ED.id,askDel:()=>setX({del:1}),noDel:()=>setX({del:0}),delOn:!!ED.del,del:del,
        delTxt:refs.length?'« '+(d[nm]||'')+' » est relié à '+refs.length+' endroit'+(refs.length>1?'s':'')+'. Les appels qui y arrivaient iront vers '+(f=>'« '+(f.t==='vm'?byId('vm',f.id).name:'Raccrocher')+' »')(repli(SV,t,ED.id))+'.':'Rien n’y est relié, la suppression est sans conséquence.',
        delL:t==='user'?'Retirer l’utilisateur':'Supprimer'};}
    const dupE=(t,id)=>{const x=byId(t,id);if(!x)return;const c=J(x);c.id=nid(t);c.name=x.name+' (copie)';if(t==='grp')c.ext=freeExt(N0.grp);if(t==='files')c.ext=freeExt(N0.files);if(t==='svi')c.ext=freeExt(N0.svi);if(t==='vm'){c.ext=c.ext+'1';c.kind='grp';}
      put(D=>{D[t].push(c);});mark('e:'+c.id);env.log('Dupliqué : '+NAMES[t]+' '+x.name,CID);env.say('Copie créée : '+c.name);return c.id;};

    /* ---------- lignes des listes et des schémas ---------- */
    const SQ=norm((s.sq||'').trim());const hit=x=>!SQ||norm([x.name||x.who||'',x.ext||'',x.num||''].join(' ')).indexOf(SQ)>=0;
    const act=(t,id)=>({open:()=>openEd(t,id),dup:()=>dupE(t,id),del:()=>openEd(t,id,'',1)});
    const dCell=d=>({l:dl(d),ty:dty(d),tc:dtc(d),is:isT(d)});
    const L={};
    L.grp=SV.grp.filter(hit).map(g=>{const r=refsOf('grp',g.id);return Object.assign({id:g.id,name:g.name,ext:g.ext,strat:STRAT[g.strat],ring:g.ring+' s',mem:ppl(g.members,()=>{}),memN:g.members.length,noMem:!g.members.length,
      vmL:g.vm?((byId('vm',g.vm)||{}).name||''):'Aucune',hasVm:!!g.vm,moh:mohL(g.moh),over:dCell(g.over),refsN:r.length,refsTxt:r.length?r.length+' lien'+(r.length>1?'s':''):'Aucun lien',
      openOver:()=>openEd('grp',g.id,'over'),addMem:()=>openEd('grp',g.id)},act('grp',g.id));});
    L.files=SV.files.filter(hit).map(q=>{const r=refsOf('files',q.id);return Object.assign({id:q.id,name:q.name,ext:q.ext,strat:STRAT[q.strat],max:q.max+' min',mem:ppl(q.agents,()=>{}),memN:q.agents.length,noMem:!q.agents.length,
      moh:mohL(q.moh),pos:q.pos?'Position annoncée':'Sans annonce',over:dCell(q.over),refsN:r.length,refsTxt:r.length?r.length+' lien'+(r.length>1?'s':''):'Aucun lien',openOver:()=>openEd('files',q.id,'over'),addMem:()=>openEd('files',q.id)},act('files',q.id));});
    L.svi=SV.svi.filter(hit).map(i=>{const r=refsOf('svi',i.id);const g=byId('snd',i.greet);return Object.assign({id:i.id,name:i.name,ext:i.ext,greet:g?'Annonce « '+g.name+' »':'Sans annonce',
      keys:i.keys.map(k=>Object.assign({k:k.k,edit:()=>openEd('svi',i.id,'k:'+k.k)},dCell(k.d))),timeout:Object.assign(dCell(i.timeout),{edit:()=>openEd('svi',i.id,'timeout')}),invalid:Object.assign(dCell(i.invalid),{edit:()=>openEd('svi',i.id,'invalid')}),
      nk:i.keys.length,refsN:r.length,orphan:!r.length,reach:r.length?'Reçoit les appels de '+r.map(y=>y.l.replace(/^Numéro /,'')).slice(0,2).join(', '):'Aucun numéro ni service n’y mène',refsTxt:r.length?r.length+' lien'+(r.length>1?'s':''):'Aucun lien',addKey:()=>openEd('svi',i.id)},act('svi',i.id));});
    L.vm=SV.vm.filter(hit).map(v=>{const r=refsOf('vm',v.id);const nmsg=(v.name.length*7)%6;return Object.assign({id:v.id,name:v.name,ext:v.ext,shared:v.kind==='grp',kindL:v.kind==='grp'?'Partagée':'Personnelle',mem:ppl(v.owners,()=>{}),memN:v.owners.length,
      mail:v.mail,mailL:v.mail?'Copie e-mail':'Sans e-mail',n:nmsg,has:nmsg>0,refsN:r.length,refsTxt:r.length?'Reçoit les appels de '+r.length+' service'+(r.length>1?'s':''):'Reliée à rien pour l’instant',refsShort:r.length?r.length+' lien'+(r.length>1?'s':''):'Aucun lien',orphan:!r.length&&v.kind==='grp'},act('vm',v.id));});
    L.snd=SV.snd.filter(hit).map(x=>{const r=refsOf('snd',x.id);const pid='s:'+x.id;return Object.assign({id:x.id,name:x.name,kindL:x.kind==='moh'?'Musique d’attente':'Annonce',dur:x.dur,refsN:r.length,refsTxt:r.length?r.map(y=>y.l).slice(0,2).join(' · '):'Utilisé nulle part',
      on:s.playing===pid,off:s.playing!==pid,cls:s.playing===pid?'play':'',toggle:()=>setState({playing:s.playing===pid?'':pid})},act('snd',x.id));});
    L.users=UX.filter(hit).map(u=>{const gs=SV.grp.filter(g=>g.members.indexOf(u.key)>=0),qs=SV.files.filter(q=>q.agents.indexOf(u.key)>=0);const fw=(SV.uo[u.key]||{}).fwd;const vmo=!!persoVm(SV,u.key);
      return {key:u.key,who:u.who,ini:u.ini,hue:u.hue,ext:u.ext,model:u.model||'',st:u.st||'off',rowCls:u.rowCls||'',role:u.isNew?'Nouvel utilisateur':(u.role||'Utilisateur'),
        grps:gs.map(g=>({l:g.name,go:()=>openEd('grp',g.id)})),fils:qs.map(q=>({l:q.name,go:()=>openEd('files',q.id)})),noGrp:!gs.length&&!qs.length,
        hasVm:vmo,noVm:!vmo,hasFwd:!!fw,noFwd:!fw,fwd:fw?dl(fw):'',seePoste:u.isNew?()=>env.say('Attribue un poste depuis « À attribuer »'):(u.see||(()=>{})),open:()=>openEd('user',u.key),del:()=>openEd('user',u.key,'',1)};});
    L.grp.forEach(r=>{const g=byId('grp',r.id);r.z=cardZ('grp',g);r.oz=dz('o:grp:'+g.id,g2=>isDest(g2)&&!(g2.k==='grp'&&g2.id===g.id),g2=>setDest(['grp',g.id,'over'],gD(g2),'Groupe '+g.name+', si personne ne répond : '+nmK(g2),'o:'+g.id),tipDest);
      r.mem=r.mem.map(m=>Object.assign(m,{s:src({k:'user',id:m.key,from:{t:'grp',id:g.id}},m.who),z:ordZ('grp',g,m.key),fr:fr('m:'+g.id+':'+m.key)}));
      Object.assign(r,{sk:g.strat,fr:fr('e:'+g.id),ofr:fr('o:'+g.id),vfr:fr('c:'+g.id+':vm'),mfr:fr('c:'+g.id+':moh')});});
    L.files.forEach(r=>{const q=byId('files',r.id);r.z=cardZ('files',q);r.oz=dz('o:files:'+q.id,g2=>isDest(g2)&&!(g2.k==='files'&&g2.id===q.id),g2=>setDest(['files',q.id,'over'],gD(g2),'File '+q.name+', si personne ne prend : '+nmK(g2),'o:'+q.id),tipDest);
      const AQ={};(wz.q.agents||[]).forEach(a=>{AQ[a.key]=a;});
      r.mem=r.mem.map(m=>Object.assign(m,{s:src({k:'user',id:m.key,from:{t:'files',id:q.id}},m.who),z:ordZ('files',q,m.key),fr:fr('m:'+q.id+':'+m.key),qs:q.id==='q1'&&AQ[m.key]?'qs-'+AQ[m.key].scls:'',qst:q.id==='q1'&&AQ[m.key]?AQ[m.key].state:''}));
      Object.assign(r,{fr:fr('e:'+q.id),ofr:fr('o:'+q.id),mfr:fr('c:'+q.id+':moh'),live:q.id==='q1'});});
    L.svi.forEach(r=>{const i=byId('svi',r.id);const okD=g2=>isDest(g2)&&!(g2.k==='svi'&&g2.id===i.id);r.z=cardZ('svi',i);
      r.fr=fr('e:'+i.id);r.gfr=fr('c:'+i.id+':greet');r.timeout.fr=fr('t:'+i.id);r.invalid.fr=fr('v:'+i.id);
      r.keys.forEach(k=>{k.fr=fr('k:'+i.id+':'+k.k);k.z=dz('k:'+i.id+':'+k.k,okD,g2=>setDest(['svi',i.id,'k:'+k.k],gD(g2),'SVI '+i.name+', touche '+k.k+' : '+nmK(g2),'k:'+i.id+':'+k.k),tipDest);});
      r.timeout.z=dz('t:'+i.id,okD,g2=>setDest(['svi',i.id,'timeout'],gD(g2),'SVI '+i.name+', rien tapé : '+nmK(g2),'t:'+i.id),tipDest);
      r.invalid.z=dz('v:'+i.id,okD,g2=>setDest(['svi',i.id,'invalid'],gD(g2),'SVI '+i.name+', erreurs : '+nmK(g2),'v:'+i.id),tipDest);
      const fk=['1','2','3','4','5','6','7','8','9','*','#','0'].find(k=>!i.keys.find(x=>x.k===k));
      r.az=dz('k+:'+i.id,g2=>okD(g2)&&!!fk,g2=>putU('SVI '+i.name+', touche '+fk+' : '+nmK(g2),D=>{D.svi.find(e=>e.id===i.id).keys.push({k:fk,d:gD(g2)});},'k:'+i.id+':'+fk),()=>'Nouvelle touche '+(fk||''));});
    L.vm.forEach(r=>{r.fr=fr('e:'+r.id);});L.snd.forEach(r=>{r.fr=fr('e:'+r.id);});L.users.forEach(r=>{r.fr=fr('e:'+r.key);});
    /* numéros entrants */
    // Écran où se règle une destination ; rien à ouvrir pour un numéro externe ou une destination vide.
    const goD=d=>{if(!d)return null;if(d.t==='plan')return ()=>setState({ed:null,tab:'plan',psel:null,dpt:''});
      if(!(d.t==='user'?uBy(d.id):['grp','files','svi','vm','snd'].indexOf(d.t)>=0&&byId(d.t,d.id)))return null;
      return ()=>setState({tab:d.t==='user'?'users':d.t,utab:null,psel:null,dpt:'',ed:{t:d.t,id:d.id,dpf:'',del:0}});};
    const NE=s.ne||'';
    const NU=SV.nums.filter(hit).map(n=>Object.assign({id:n.id,num:n.num,type:n.type,fr:fr('n:'+n.id),sel:NE===n.id,cls:NE===n.id?'on':'',edit:()=>setState({ne:NE===n.id?'':n.id,dpt:''}),go:goD(n.d),
      z:dz('n:'+n.id,isDest,g2=>setDest(['nums',n.id],gD(g2),'Numéro '+n.num+' : '+nmK(g2),'n:'+n.id),tipDest),
      rm:()=>{put(D=>{D.nums=D.nums.filter(x=>x.id!==n.id);});setState({ne:''});env.log('Numéro rendu à l’opérateur : '+n.num,CID);env.say(n.num+' retiré du client');},canRm:n.type!=='Principal'},dCell(n.d)));
    const nuSel=SV.nums.find(n=>n.id===NE);
    const nu={rows:NU,dp:nuSel?PK(nuSel.d,v=>{put(D=>{const x=D.nums.find(y=>y.id===NE);if(x)x.d=v;});mark('n:'+NE);},ALLOW.nums,'Numéro '+nuSel.num):{},
      add:()=>{const dg=(s.numIn||'').replace(/\D/g,'');if(dg.length!==10){env.say('Saisis le numéro à 10 chiffres attribué par l’opérateur');return;}const num=dg.replace(/(\d{2})(?=\d)/g,'$1 ');if(SV.nums.some(n=>n.num===num)){env.say('Ce numéro est déjà sur le client');return;}const id='new-n-'+Math.random().toString(36).slice(2,8);
        put(D=>{D.nums.push({id:id,num:num,type:'Ligne directe',d:null});});setState({ne:id,dpt:'',numIn:''});mark('n:'+id);},numIn:s.numIn||'',setNumIn:e=>setState({numIn:e.target.value}),n:SV.nums.length};
    /* plan d'appel : destination de chaque branche, puis la chaîne suivie automatiquement */
    /* ---------- horaires : jeux d'horaires, plages, jours fériés, fermeture immédiate ---------- */
    const DAYS=['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'],DAB=['Lun.','Mar.','Mer.','Jeu.','Ven.','Sam.','Dim.'];
    const nowD=new Date(),dI=(nowD.getDay()+6)%7,hNow=nowD.getHours()+nowD.getMinutes()/60,ddmm=pad(nowD.getDate())+'/'+pad(nowD.getMonth()+1);
    const HSEL=SV.hor.find(h=>h.id===(s.hid2||SV.plan.hor))||SV.hor[0];const HPLAN=SV.hor.find(h=>h.id===SV.plan.hor)||SV.hor[0];
    const tH=x=>{const h=Math.floor(x),m=Math.round((x-h)*60);return pad(h)+':'+pad(m);};
    const pT=v=>{const m=/^(\d{1,2}):(\d{2})$/.exec(v||'');return m?Math.min(24,parseInt(m[1],10)+parseInt(m[2],10)/60):null;};
    const norm2=bs=>{const a=bs.map(b=>[Math.max(0,Math.min(24,b[0])),Math.max(0,Math.min(24,b[1]))]).filter(b=>b[1]-b[0]>=0.25).sort((x,y)=>x[0]-y[0]);const o=[];a.forEach(b=>{const l=o[o.length-1];if(l&&b[0]<=l[1])l[1]=Math.max(l[1],b[1]);else o.push(b.slice());});return o;};
    const sumTxt=h=>{const g=[];h.days.forEach((b,i)=>{const k=JSON.stringify(b);const l=g[g.length-1];if(l&&l.k===k)l.to=i;else g.push({k:k,from:i,to:i,b:b});});
      const part=g.filter(x=>x.b.length).map(x=>(x.from===x.to?DAYS[x.from].toLowerCase():'du '+DAYS[x.from].toLowerCase()+' au '+DAYS[x.to].toLowerCase())+', '+x.b.map(b=>fh(b[0])+' à '+fh(b[1])).join(' et '));
      return part.length?'Ouvert '+part.join(' ; '):'Jamais ouvert';};
    const CL=env.closure||null;
    const wzAt=(h,open,di,hh,dm)=>(h.wz||[]).some(p=>p.open===open&&p.wd.indexOf(di+1)>=0&&p.md.indexOf(+dm.slice(0,2))>=0&&p.m.indexOf(+dm.slice(3))>=0&&tH(hh)>=p.from&&tH(hh)<p.to);
    const isOpenAt=(h,di,hh,dm)=>{if(wzAt(h,false,di,hh,dm))return false;if(h.hol.indexOf(dm)>=0)return false;const ex=h.exc.find(x=>x.d===dm);if(ex)return ex.mode==='am'?hh>=9&&hh<12:false;return h.days[di].some(b=>hh>=b[0]&&hh<b[1])||wzAt(h,true,di,hh,dm);};
    const OPEN=!CL&&isOpenAt(HPLAN,dI,hNow,ddmm);
    const nextChg=(()=>{const b0=new Date(nowD);b0.setSeconds(0,0);b0.setMinutes(Math.ceil(b0.getMinutes()/15)*15);for(let k=0;k<7*96;k++){const t=new Date(b0.getTime()+k*15*60000);const v=isOpenAt(HPLAN,(t.getDay()+6)%7,t.getHours()+t.getMinutes()/60,pad(t.getDate())+'/'+pad(t.getMonth()+1));if(v!==OPEN){const dd=Math.floor((new Date(t).setHours(0,0,0,0)-new Date(nowD).setHours(0,0,0,0))/864e5);return (dd===0?'à ':dd===1?'demain à ':DAYS[(t.getDay()+6)%7].toLowerCase()+' à ')+fh(t.getHours()+t.getMinutes()/60);}}return '';})();
    const nowL=CL?'Fermé exceptionnellement'+(CL.untilL?', '+CL.untilL:''):OPEN?'Ouvert maintenant'+(nextChg?', ferme '+nextChg:''):'Fermé'+(nextChg?', rouvre '+nextChg:'');
    const HD=s.hd||null,HS=s.hsel||null;
    const putH=(fn,fk)=>{put(D=>{const h=D.hor.find(x=>x.id===HSEL.id);if(h)fn(h,D);});if(fk)mark(fk);};
    const hourAt=e=>{const r=e.currentTarget.getBoundingClientRect();const x=(e.clientX-r.left)/r.width*24;return Math.max(0,Math.min(24,Math.round(x*4)/4));};
    // Écriture courte des heures et des dates : « 9h », « 12h30 », « 24 déc. »
    const hs=t=>{const p=t.split(':');return +p[0]+'h'+(p[1]==='00'?'':p[1]);};
    const MOL=['janv.','févr.','mars','avril','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
    const dL=d=>(+d.slice(0,2)===1?'1er':+d.slice(0,2))+' '+(MOL[+d.slice(3)-1]||'');
    const wzL=p=>(p.open?'Ouvert':'Fermé')+(p.from==='00:00'&&p.to==='23:59'?' toute la journée':p.to==='23:59'?' dès '+hs(p.from):' de '+hs(p.from)+' à '+hs(p.to))+(p.d?' · '+dl(p.d):'');
    const wkH=HSEL.days.map((bs0,i)=>{let bs=bs0.map(b=>b.slice());let dragI=-1;
      if(HD&&HD.day===i){if(HD.idx>=0&&bs[HD.idx]){bs[HD.idx]=[HD.s,HD.e];dragI=HD.idx;}else if(HD.mode==='new'&&HD.moved){bs.push([HD.s,HD.e]);dragI=bs.length-1;}}
      return {d:DAYS[i],ab:DAB[i],i:i,today:i===dI,cls:(i===dI?'today ':'')+(bs0.length?'':'closed ')+(fr('hb:'+HSEL.id+':'+i)),closed:!bs0.length&&!(HD&&HD.day===i),open:!!bs0.length,
        sw:{cls:bs0.length?'on':'',a:bs0.length?'true':'false',t:()=>putH(h=>{h.days[i]=h.days[i].length?[]:(h.days.find(x=>x.length)||[[9,12.5],[14,17.5]]).map(b=>b.slice());},'hb:'+HSEL.id+':'+i)},
        add:()=>{putH(h=>{const l=h.days[i][h.days[i].length-1];const st=l?Math.min(23,l[1]+1):9;h.days[i]=norm2(h.days[i].concat([[st,Math.min(24,st+3)]]));},'hb:'+HSEL.id+':'+i);setState({hsel:{day:i,idx:HSEL.days[i].length}});},
        bands:bs.map((b,j)=>({i:j,l:Math.round(b[0]/24*1000)/10,w:Math.round((b[1]-b[0])/24*1000)/10,from:hs(tH(b[0])),to:hs(tH(b[1])),aria:DAYS[i]+', de '+fh(b[0])+' à '+fh(b[1]),
          cls:(j===dragI?'drag ':'')+(HS&&HS.day===i&&HS.idx===j?'sel':''),pick:()=>setState({hsel:{day:i,idx:j}})})),
        down:e=>{if(e.button!==undefined&&e.button!==0)return;const el=e.target.closest?e.target.closest('[data-m]'):null;const mode=el?el.getAttribute('data-m'):'new';const idx=el?parseInt(el.getAttribute('data-b'),10):-1;const h=hourAt(e);
          try{e.currentTarget.setPointerCapture(e.pointerId);}catch(x){}const b=idx>=0?bs0[idx]:null;e.preventDefault();
          setState({hd:{day:i,idx:idx,mode:mode,h0:h,os:b?b[0]:h,oe:b?b[1]:h,s:b?b[0]:h,e:b?b[1]:h+0.25,moved:false}});},
        move:e=>{if(!HD||HD.day!==i)return;const h=hourAt(e);let a=HD.s,z=HD.e;
          if(HD.mode==='l')a=Math.min(h,HD.oe-0.25);else if(HD.mode==='r')z=Math.max(h,HD.os+0.25);else if(HD.mode==='m'){let dl2=h-HD.h0;dl2=Math.max(-HD.os,Math.min(24-HD.oe,dl2));a=HD.os+dl2;z=HD.oe+dl2;}else{a=Math.min(HD.h0,h);z=Math.max(HD.h0,h);}
          if(a!==HD.s||z!==HD.e)setState({hd:Object.assign({},HD,{s:a,e:z,moved:HD.moved||Math.abs(h-HD.h0)>=0.25})});},
        up:e=>{if(!HD||HD.day!==i)return;const d0=HD;setState({hd:null});
          if(!d0.moved){if(d0.idx>=0){setState({hsel:{day:i,idx:d0.idx}});return;}const st=Math.max(0,Math.min(23,d0.h0));putH(h=>{h.days[i]=norm2(h.days[i].concat([[st,st+1]]));},'hb:'+HSEL.id+':'+i);setState({hsel:null});return;}
          putH(h=>{const a=h.days[i].map(b=>b.slice());if(d0.idx>=0)a[d0.idx]=[d0.s,d0.e];else a.push([d0.s,d0.e]);h.days[i]=norm2(a);},'hb:'+HSEL.id+':'+i);setState({hsel:null});},
        dragging:!!HD&&HD.day===i,tip:HD&&HD.day===i?tH(HD.s)+' à '+tH(HD.e):''};});
    const selB=HS&&HSEL.days[HS.day]&&HSEL.days[HS.day][HS.idx]?HSEL.days[HS.day][HS.idx]:null;
    const bandEd=selB?{on:true,day:DAYS[HS.day],from:tH(selB[0]),to:tH(selB[1]),
      setFrom:e=>{const v=pT(e.target.value);if(v===null)return;putH(h=>{const b=h.days[HS.day][HS.idx];if(b&&v<b[1])b[0]=v;});},
      setTo:e=>{const v=pT(e.target.value);if(v===null)return;putH(h=>{const b=h.days[HS.day][HS.idx];if(b&&v>b[0])b[1]=v;});},
      rm:()=>{putH(h=>{h.days[HS.day].splice(HS.idx,1);},'hb:'+HSEL.id+':'+HS.day);setState({hsel:null});},close:()=>setState({hsel:null}),
      copy:DAYS.map((d,i)=>({l:DAB[i],hide:i===HS.day,show:i!==HS.day,go:()=>putH(h=>{h.days[i]=h.days[HS.day].map(b=>b.slice());},'hb:'+HSEL.id+':'+i)})),
      copyWk:()=>{putH(h=>{[0,1,2,3,4].forEach(i=>{h.days[i]=h.days[HS.day].map(b=>b.slice());});});mark('hb:'+HSEL.id+':0');env.say('Horaires du '+DAYS[HS.day].toLowerCase()+' recopiés du lundi au vendredi');}}:{on:false};
    const FERIES=env.defaults.holidays;
    const byDate=(a,b)=>a.slice(3).localeCompare(b.slice(3))||a.localeCompare(b);
    /* fêtes mobiles restées à la date d'une année passée : from, to, nom et année */
    const MOVED=env.defaults.moved||{y:0,days:[]};const oldY=o=>[...new Set(o.map(m=>m.y))].sort().join(' et ');const oldH=h=>MOVED.days.filter(m=>h.hol.includes(m.from));
    const TODAY=nowD.getFullYear()+pad(nowD.getMonth()+1)+pad(nowD.getDate());const goneX=x=>!!x.y&&x.y+x.d.slice(3)+x.d.slice(0,2)<TODAY;const exL=x=>dL(x.d)+(x.y?' '+x.y:'');const nGone=HSEL.exc.filter(goneX).length;
    const toYear=h=>{oldH(h).forEach(m=>{h.hol=h.hol.filter(d=>d!==m.from);if(!h.hol.includes(m.to))h.hol.push(m.to);});h.hol.sort(byDate);};
    const hz={sets:SV.hor.map(h=>({l:h.name,cls:h.id===HSEL.id?'on':'',cur:h.id===HSEL.id?'true':'false',plan:h.id===SV.plan.hor,pick:()=>setState({hid2:h.id,hsel:null})})),
      name:HSEL.name,setName:e=>{const v=e.target.value;putH(h=>{h.name=v;});},isPlan:HSEL.id===SV.plan.hor,notPlan:HSEL.id!==SV.plan.hor,
      usePlan:()=>{put(D=>{D.plan.hor=HSEL.id;});mark('p:open');env.say('Le plan d’appel suit maintenant « '+HSEL.name+' »');},
      addSet:()=>{const id='new-h-'+Math.random().toString(36).slice(2,8);put(D=>{const c=J(HSEL);delete c.wz;delete c.wzx;c.id=id;c.name='Horaires '+(D.hor.length+1);D.hor.push(c);});setState({hid2:id,hsel:null});env.say('Nouveau jeu d’horaires créé à partir de « '+HSEL.name+' »');},
      canDel:SV.hor.length>1&&HSEL.id!==SV.plan.hor,delSet:()=>{put(D=>{D.hor=D.hor.filter(h=>h.id!==HSEL.id);});setState({hid2:SV.plan.hor,hsel:null});},
      week:wkH,band:bandEd,chg:CHG['hor:'+HSEL.id]?'chg':'',sum:sumTxt(HSEL),planSum:sumTxt(HPLAN),planName:HPLAN.name,nowL:nowL,open:OPEN,dayPct:Math.round(hNow/24*1000)/10,
      hol:HSEL.hol.map(d=>({d:d,l:dL(d),old:(m=>m?m.l+' '+m.y:'')(oldH(HSEL).find(m=>m.from===d)),fr:fr('hd:'+d),rm:()=>putH(h=>{h.hol=h.hol.filter(x=>x!==d);})})),nHol:HSEL.hol.length,nOld:oldH(HSEL).length,oldTxt:(o=>o.length+' date'+(o.length>1?'s':'')+' de '+oldY(o))(oldH(HSEL)),oldYear:MOVED.y,toYear:()=>{putH(toYear);env.say('Fêtes mobiles passées aux dates de '+MOVED.y);},
      holIn:s.holIn||'',setHolIn:e=>setState({holIn:e.target.value}),
      addHol:()=>{const v=s.holIn||'';const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v);if(!m){env.say('Choisis une date');return;}const d=m[3]+'/'+m[2];putH(h=>{if(h.hol.indexOf(d)<0){h.hol.push(d);h.hol.sort(byDate);}},'hd:'+d);setState({holIn:''});},
      addFr:()=>{putH(h=>{toYear(h);FERIES.forEach(d=>{if(h.hol.indexOf(d)<0)h.hol.push(d);});h.hol.sort(byDate);});env.say('Jours fériés français ajoutés');},
      nGone:nGone,goneTxt:nGone+(nGone>1?' fermetures passées':' fermeture passée'),rmGone:()=>{putH(h=>{h.exc=h.exc.filter(x=>!goneX(x));});env.say(nGone>1?'Fermetures passées retirées':'Fermeture passée retirée');},
      exc:HSEL.exc.map(x=>({d:exL(x),gone:goneX(x),l:x.l,modeL:x.mode==='am'?'Ouvert de 9h à 12h':'Fermé toute la journée',am:x.mode==='am',fr:fr('ex:'+x.id),rm:()=>putH(h=>{h.exc=h.exc.filter(y=>y.id!==x.id);})})),
      wz:(HSEL.wz||[]).map(p=>({k:p.k,l:p.l,s:wzL(p),
        rm:()=>putH(h=>{h.wz=(h.wz||[]).filter(x=>x.k!==p.k);h.wzx=(h.wzx||[]).concat([p.k]);})})),
      noExc:!HSEL.exc.length&&!(HSEL.wz||[]).length,exD:s.exD||'',exL:s.exL||'',exM:s.exM||'closed',setExD:e=>setState({exD:e.target.value}),setExL:e=>setState({exL:e.target.value}),
      exModes:[['closed','Fermé'],['am','Ouvert le matin']].map(o=>({l:o[1],cls:(s.exM||'closed')===o[0]?'on':'',cur:(s.exM||'closed')===o[0]?'true':'false',pick:()=>setState({exM:o[0]})})),
      addExc:()=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s.exD||'');if(!m){env.say('Choisis la date de la fermeture');return;}const id='x'+(Date.now()%1000000).toString(36);
        const d=m[3]+'/'+m[2];putH(h=>{h.exc=h.exc.filter(x=>x.d!==d).concat([{id:id,d:d,y:+m[1],l:(s.exL||'').trim()||'Fermeture exceptionnelle',mode:s.exM||'closed'}]);},'ex:'+id);setState({exD:'',exL:''});}};
    /* fermeture immédiate : s'applique tout de suite, hors brouillon */
    /* le choix de la durée, de la destination et de l'annonce se fait dans ClosePanel */
    const GR=[['grp','Groupes'],['files','Files d’attente'],['svi','Menus vocaux'],['vm','Boîtes vocales']];
    const clDests=GR.flatMap(g=>(PUB[g[0]]||[]).map(x=>({v:g[0]+':'+x.id,l:x.name+(x.ext?' ('+x.ext+')':''),g:g[1]}))).concat([{v:'hang:',l:'Raccrocher',g:'Autre'}]);
    const clv={on:!!CL,off:!CL,panel:!!s.clOpen&&!CL,toggle:()=>setState({clOpen:!s.clOpen}),
      msgs:SV.snd.filter(x=>x.kind==='ann').map(x=>({id:x.id,l:x.name})),
      dests:clDests,
      destL:dl(SV.plan.closed),hasDest:!!SV.plan.closed,defDest:(()=>{const v=(PUB.vm||[]).find(x=>x.kind!=='perso');return v?'vm:'+v.id:'';})(),
      go:(until,sound,dest)=>{setState({clOpen:false});env.close(until,sound||'',dest||null);},
      reopen:()=>env.reopen(),
      bar:CL?'Fermé exceptionnellement depuis '+hm(new Date(CL.at))+', '+(CL.untilLabel||''):'',barSub:CL?(CL.dest?'Les appels vont vers : '+dl(CL.dest):'Les appels suivent la branche « Fermé » : '+dl(PUB.plan.closed))+(CL.sound?', avec l’annonce « '+((byId('snd',CL.sound)||{}).name||'')+' ».':'.'):''};
    const NXT=d=>{if(!d)return null;const x=d.t==='user'?null:byId(d.t,d.id);if(d.t==='grp'&&x)return {d:x.over,wl:'Personne ne répond en '+x.ring+' s'};if(d.t==='files'&&x)return {d:x.over,wl:'Personne ne prend en '+x.max+' min'};
      if(d.t==='user'){const f=(SV.uo[d.id]||{}).fwd;if(f)return {d:f,wl:'Pas de réponse en 20 s'};const pv=persoVm(SV,d.id);if(pv)return {d:{t:'vm',id:pv.id},wl:'Pas de réponse en 20 s'};}return null;};
    const subOf=d=>{if(!d)return 'Choisis une destination';const x=d.t==='user'?uBy(d.id):byId(d.t,d.id);
      switch(d.t){case 'grp':return x?x.members.length+' poste'+(x.members.length>1?'s':'')+' · '+STRAT[x.strat].toLowerCase():'';case 'files':return x?x.agents.length+' agent'+(x.agents.length>1?'s':'')+' · musique '+mohL(x.moh).toLowerCase():'';
        case 'svi':return x?x.keys.map(k=>k.k).join(', ')+' au clavier':'';case 'user':return x?'Poste '+x.ext:'';case 'vm':return x?(x.greet?'Annonce « '+((byId('snd',x.greet)||{}).name||'')+' »':'Annonce standard')+(x.mail?' · copie e-mail':''):'';
        case 'snd':return 'Puis raccroche';case 'ext':return 'Transfert hors du client';case 'hang':return 'Fin de l’appel';}return '';};
    const chain=d0=>{const out=[];let d=d0,wl='',seen={};for(let i=0;i<7&&d;i++){const key=d.t+':'+(d.id||d.num||'');const loop=!!seen[key];seen[key]=1;
        const own=d.t==='user'?(d.id?['user',d.id]:null):(['grp','files','svi','vm','snd'].indexOf(d.t)>=0&&d.id?[d.t,d.id]:null);const dd=d;const nx=loop?null:NXT(d);
        out.push({i:i,n:i+1,l:dl(d),ty:dty(d),tc:dtc(d),is:isT(d),sub:loop?'Boucle : l’appel revient ici, change une destination':subOf(d),wl:wl,first:i===0,notFirst:i>0,loop:loop,cls:loop?'loop':'',
          open:own?()=>openEd(own[0],own[1]):()=>{},canOpen:!!own,
          canNext:!loop&&['grp','files','user'].indexOf(d.t)>=0,nextL:d.t==='user'?'Changer son renvoi':'Changer la suite',next:()=>openEd(dd.t==='user'?'user':dd.t,dd.id,dd.t==='user'?'fwd':'over')});
        if(loop||!nx)break;wl=nx.wl;d=nx.d;}return out;};
    const PB=s.pb||'';
    const BR=[['open','Ouvert',sumTxt(HPLAN)],['closed','Fermé',CL?'Fermeture exceptionnelle en cours':'En dehors des horaires, les '+HPLAN.hol.length+' jours fériés et les fermetures exceptionnelles']].map(b=>{const live=b[0]==='open'?OPEN:!OPEN;const ch=chain(SV.plan[b[0]]);
      const z=dz('p:'+b[0],isDest,g2=>putU('Plan d’appel, '+(b[0]==='open'?'ouvert':'fermé')+' : '+nmK(g2),D=>{D.plan[b[0]]=gD(g2);},'p:'+b[0]),tipDest);
      if(ch[0])ch[0].fr=fr('p:'+b[0]);ch.forEach(c=>{if(!c.fr)c.fr='';});
      return {fr:fr('p:'+b[0]),z:z,id:b[0],l:b[1],when:b[2],live:live,cls:(live?'is-live':'is-idle')+(PB===b[0]?' edit':''),dl:dl(SV.plan[b[0]]),tc:dtc(SV.plan[b[0]]),chain:ch,n:ch.length,open:PB===b[0],
        edit:()=>setState({pb:PB===b[0]?'':b[0],dpt:''}),editL:PB===b[0]?'Fermer':'Changer'};});
    const pbSel=PB?SV.plan[PB]:null;
    const plv={br:BR,nums:SV.nums.filter(n=>n.d&&n.d.t==='plan').map(n=>({num:n.num,go:()=>setState({tab:'nums',ne:n.id})})),
      dp:PB?PK(pbSel,v=>{put(D=>{D.plan[PB]=v;});mark('p:'+PB);env.log('Plan d’appel, '+(PB==='open'?'ouvert':'fermé')+' : '+dl(v),CID);},ALLOW.plan,PB==='open'?'Quand c’est ouvert':'Quand c’est fermé'):{},
      rows:[].concat.apply([],BR.map(b=>b.chain.map(c=>Object.assign({},c,{br:b.l,brCls:b.live?'is-live':'',edit:c.first?b.edit:(c.canOpen?c.open:b.edit)})))),
      hor:()=>setState({tab:'hor',hid2:SV.plan.hor}),horName:HPLAN.name,nowL:nowL,simCls:s.sim?(s.sim%2?'sim-a':'sim-b'):''};
    /* ---------- problèmes, publication, versions ---------- */
    const PRB=[];
    const eo=extOwners();const seenX={};eo.forEach(x=>{if(seenX[x.ext])PRB.push({lvl:'err',l:'Le numéro '+x.ext+' est utilisé deux fois : '+seenX[x.ext].l+' et '+x.l,go:()=>openEd(x.t,x.id)});else seenX[x.ext]=x;});
    ['grp','files','svi','vm','snd'].forEach(t=>SV[t].forEach(x=>{if(!String(x.name||'').trim())PRB.push({lvl:'err',l:NAMES[t]+' sans nom',go:()=>openEd(t,x.id)});}));
    SV.svi.forEach(i=>i.keys.forEach(k=>{if(!k.d)PRB.push({lvl:'err',l:'SVI '+i.name+' : la touche '+k.k+' ne mène nulle part',go:()=>openEd('svi',i.id,'k:'+k.k)});}));
    BR.forEach(b=>{if(b.chain.some(c=>c.loop))PRB.push({lvl:'err',l:'Boucle dans le plan d’appel, branche « '+b.l+' »',go:()=>setState({tab:'plan'})});});
    if(plv.nums.length)BR.forEach(b=>{if(!SV.plan[b.id])PRB.push({lvl:'warn',l:'Plan d’appel, branche « '+b.l+' » : les appels n’arrivent nulle part',go:()=>goOwn(['plan',b.id])});});
    SV.nums.forEach(n=>{if(!n.d)PRB.push({lvl:'warn',l:'Le '+n.num+' n’arrive nulle part',go:()=>setState({tab:'nums',ne:n.id})});});
    SV.grp.forEach(g=>{if(!g.members.length)PRB.push({lvl:'warn',l:'Groupe '+g.name+' : aucun membre, personne ne sonnera',go:()=>openEd('grp',g.id)});});
    SV.files.forEach(q=>{if(!q.agents.length)PRB.push({lvl:'warn',l:'File '+q.name+' : aucun agent',go:()=>openEd('files',q.id)});});
    SV.vm.forEach(v=>{if(v.kind==='grp'&&!v.owners.length)PRB.push({lvl:'warn',l:'Boîte '+v.name+' : personne ne la consulte',go:()=>openEd('vm',v.id)});});
    (SV.hor||[]).forEach(h=>{if(!h.days.some(d=>d.length))PRB.push({lvl:'warn',l:'Horaires '+h.name+' : jamais ouvert, tous les appels iront sur « Fermé »',go:()=>setState({tab:'hor',hid2:h.id})});});
    (SV.hor||[]).forEach(h=>{const o=oldH(h);if(o.length)PRB.push({lvl:'warn',l:'Horaires '+h.name+' : '+[...new Set(o.map(m=>m.l))].join(', ')+' aux dates de '+oldY(o),go:()=>setState({tab:'hor',hid2:h.id})});});
    (SV.hor||[]).forEach(h=>{const g=h.exc.filter(goneX);if(g.length)PRB.push({lvl:'warn',l:'Horaires '+h.name+' : '+g.map(exL).join(', ')+(g.length>1?', fermetures passées qui reviendront':', fermeture passée qui reviendra')+' chaque année',go:()=>setState({tab:'hor',hid2:h.id})});});
    Object.keys(SV.uo||{}).forEach(k=>{if(SV.hid.indexOf(k)>=0||!uBy(k))return;const e=userLineErrors(SV.uo[k]);[e.cid,e.email,e.mob].filter(Boolean).forEach(m=>PRB.push({lvl:'err',l:uBy(k).who+' : '+m.replace(/\.$/,''),go:()=>openEd('user',k)}));});
    const nErr=PRB.filter(p=>p.lvl==='err').length,nWarn=PRB.length-nErr;
    const STEPS=['Vérification de la configuration','Envoi des changements à Wazo','Rechargement du plan d’appel','Publié'];
    const VERS=env.versions||[];
    const publish=()=>{if(nErr){setState({pbOpen:true});env.say(nErr+' erreur'+(nErr>1?'s':'')+' à corriger avant de publier');return;}if(s.pubing)return;env.publish(DIFF.map(d=>({s:d.k,l:d.l})));};
    const PBING=s.pubing||0;
    const pbv={has:DIFF.length>0||PBING>0||!!s.pubOk,n:DIFF.length,nL:DIFF.length>1?'changements non publiés':'changement non publié',busy:PBING>0,idle:!PBING&&DIFF.length>0,ok:!PBING&&!DIFF.length&&!!s.pubOk,
      cls:PBING?'busy':(!DIFF.length&&s.pubOk?'done':(nErr||s.pubErr?'bad':'')),
      sub:s.pubErr?'Publication interrompue : '+s.pubErr:nErr?nErr+' erreur'+(nErr>1?'s':'')+' à corriger avant de publier':nWarn?nWarn+' point'+(nWarn>1?'s':'')+' à vérifier':'Pas encore envoyé à Wazo',
      blocked:nErr>0,pubL:nErr?'Corriger d’abord':'Publier',
      okL:'Publié à '+(VERS[0]?VERS[0].t:''),
      steps:STEPS.map((l,i)=>({l:l,cls:PBING>i+1||PBING===4?'done':PBING===i+1?'cur':''})),stepL:STEPS[Math.max(0,PBING-1)],pct:Math.round(Math.min(PBING,4)/4*100),
      open:!!s.pbOpen,toggle:()=>setState({pbOpen:!s.pbOpen}),openL:s.pbOpen?'Masquer':'Voir les changements',
      items:DIFF,probs:PRB.map(p=>Object.assign({},p,{go:()=>{setState({pbOpen:false});p.go();},cls:p.lvl,isErr:p.lvl==='err'})),hasProbs:PRB.length>0,noProbs:!PRB.length,
      sim:()=>setState(st=>({tab:'plan',view:'sch',pv:'sim',ed:null,psel:null,pbOpen:false,sim:(st.sim||0)+1})),publish:publish,
      askAll:()=>setState({pbx:1}),noAll:()=>setState({pbx:0}),confirmAll:!!s.pbx,notConfirm:!s.pbx,
      discard:()=>{setState({pbx:0,pbOpen:false,ed:null,draft:null});env.discard();}};
    const versV=VERS.map((v,i)=>({id:v.id,t:v.t,who:v.who,cut:v.cut,undo:v.undo,what:v.cut?'Publication interrompue':v.n+' changement'+(v.n>1?'s':'')+' publié'+(v.n>1?'s':''),diff:v.diff.map(d=>({s:d.s,l:d.l,cls:{'+':'add','~':'mod','-':'del'}[d.s]||''})),first:i===0,
      
      /* la dernière et les interrompues s'annulent (état d'avant), les autres se reprennent telles quelles */
      back:()=>env.restore(v.id,i===0||v.cut)}));
    const selK=ED?(ED.t==='user'?'user':ED.t)+':'+ED.id:'';
    const deco=(t,r,id)=>{r.chg=chgOf(t,id)?'chg':'';r.sel=selK===t+':'+id?'sel':'';};
    L.grp.forEach(r=>deco('grp',r,r.id));L.files.forEach(r=>deco('files',r,r.id));L.svi.forEach(r=>deco('svi',r,r.id));L.vm.forEach(r=>deco('vm',r,r.id));L.snd.forEach(r=>deco('snd',r,r.id));L.users.forEach(r=>deco('user',r,r.key));
    NU.forEach(r=>{r.chg=CHG['nums:'+r.id]?'chg':'';});BR.forEach(b=>{b.chg=CHG['plan:'+b.id]?'chg':'';});
    const VW=s.view||'sch';
    const SX={L:L,nu:nu,pl:plv,ed:edv,q:s.sq||'',setQ:e=>setState({sq:e.target.value}),clrQ:()=>setState({sq:''}),hasQ:!!(s.sq||'').trim(),
      vS:VW==='sch',vL:VW==='list',vcS:VW==='sch'?'on':'',vcL:VW==='list'?'on':'',vaS:VW==='sch'?'true':'false',vaL:VW==='list'?'true':'false',
      setS:()=>setState({view:'sch'}),setL:()=>setState({view:'list'}),
      add:{grp:()=>newEd('grp'),files:()=>newEd('files'),svi:()=>newEd('svi'),vm:()=>newEd('vm'),snd:()=>env.pickSound(null),user:()=>newEd('user')},
      n:{grp:L.grp.length,files:L.files.length,svi:L.svi.length,vm:L.vm.length,snd:L.snd.length,users:L.users.length,nums:NU.length},
      u:(()=>{const P={grp:['groupe','groupes'],files:['file','files'],svi:['SVI','SVI'],vm:['boîte','boîtes'],snd:['son','sons'],users:['personne','personnes'],nums:['numéro','numéros']};const c={grp:L.grp.length,files:L.files.length,svi:L.svi.length,vm:L.vm.length,snd:L.snd.length,users:L.users.length,nums:NU.length};const o={};Object.keys(P).forEach(k=>{o[k]=P[k][c[k]>1?1:0];});return o;})(),
      none:{grp:!!SQ&&!L.grp.length,files:!!SQ&&!L.files.length,svi:!!SQ&&!L.svi.length,vm:!!SQ&&!L.vm.length,snd:!!SQ&&!L.snd.length,users:!!SQ&&!L.users.length,nums:!!SQ&&!NU.length},
      pb:pbv,edOn:!!edv.on,hz:hz,cl:clv,      pal:PAL,trash:trashZ,showTrash:(!!DG&&!!DG.from&&(DG.from.t==='grp'||DG.from.t==='files'))||s.dpop==='x',vtgCls:VW==='list'?'l':'s',undoCls:((s.undo||{}).n||0)%2?'ua':'ub',wqN:(wz.q.calls||[]).length,wqHas:(wz.q.calls||[]).length>0,dgCls:DG?'dragging':'',
      hasUndo:!!s.undo&&s.undo.cid===CID,undoL:(s.undo||{}).l||'',undo:()=>{const u=s.undo;if(!u)return;env.persist(u.d);setState({draft:u.d,undo:null});env.say('Annulé : '+u.l);},noUndo:()=>setState({undo:null}),
      wq:wz.q,vmCount:SV.vm.length,edCls:ED?'edopen':''};
    const VK=Math.max(0,Math.min(s.vmk||0,SV.vm.length-1)),vmS=SV.vm[VK]||{name:'',ext:'',owners:[],id:''};
    SX.vmPick=SV.vm.map((v,i)=>({ext:v.ext,l:v.name,cls:i===VK?'on':'',pick:()=>setState({vmk:i})}));SX.vmSel={who:vmS.name,ext:vmS.ext,shared:vmS.kind==='grp'};SX.vmMembers=ppl(vmS.owners||[],()=>{}).map(u=>u.who);SX.vmEdit=()=>openEd('vm',vmS.id);

    SX.vers=versV;SX.L=L;

    /* options des messageries : réglages Wazo de la boîte choisie */
    const vmS2=SV.vm[VK];
    const vmOpts=(vmS2,go,pick)=>{const setV=p=>{put(D=>{const v=D.vm.find(x=>x.id===vmS2.id);if(v)Object.assign(v,p);});mark('e:'+vmS2.id);};
    return {id:vmS2.id,name:vmS2.name,ext:vmS2.ext,
      ask:sw(!!vmS2.ask,()=>setV({ask:!vmS2.ask})),
      mail:sw(!!vmS2.mail,()=>setV({mail:!vmS2.mail})),
      attach:sw(vmS2.attach!==false,()=>setV({attach:vmS2.attach===false})),
      del:sw(!!vmS2.del,()=>{if(!vmS2.del&&!(vmS2.mail&&/@/.test(vmS2.email||''))){env.say('Active la copie par e-mail avec une adresse avant de supprimer après envoi');return;}setV({del:!vmS2.del});}),
      email:vmS2.email||'',setEmail:e=>setV({email:e.target.value}),mailOn:!!vmS2.mail,
      maxm:seg(String(vmS2.maxm||100),[['50','50'],['100','100'],['200','200'],['0','Sans limite']],v=>setV({maxm:Number(v)})),
      lang:seg(vmS2.lang||'fr_FR',[['fr_FR','Français'],['en_US','Anglais'],['es_ES','Espagnol']],v=>setV({lang:v})),
      pick:pick,edit:go,chg:CHG['vm:'+vmS2.id]?'chg':''};};
    SX.vmo=vmS2?vmOpts(vmS2,SX.vmEdit,SX.vmPick):null;
    /* messageries d'une personne : la sienne, et les boîtes partagées qu'elle consulte */
    if(ED&&ED.t==='user'){const mine=persoVm(SV,ED.id);SX.ubox={own:mine?vmOpts(mine,()=>{},[]):null,
      shared:SV.vm.filter(v=>v!==mine&&(v.owners||[]).indexOf(ED.id)>=0).map(v=>({id:v.id,name:v.name,ext:v.ext,go:()=>setState({tab:'vm',ed:{t:'vm',id:v.id,dpf:'',del:0},dpt:''})}))};}

    /* schémas (components/schema) : brouillon, libellés et actions du moteur */
    SX.g={SV,PUB:SV0,UX,CL,OPEN,HPLAN,PRB,CHG,STRAT,ALLOW,dl,dty,subOf,mohL,isOpenAt,byId,uBy,openEd,PK,
      ed:ED?{t:ED.t,id:ED.id,f:ED.dpf||''}:null,
      setDest:(own,v,label,fk)=>setDest(own,v,label,fk),
      setFwd:(k,v)=>putU(((uBy(k)||{}).who||'Utilisateur')+', si pas de réponse : '+(v?dl(v):'aucun renvoi'),D=>{D.uo[k]=Object.assign({},D.uo[k]||{},{fwd:v});},'e:'+k),
      quick:(t)=>quickNew(t),
      rmNum:(id)=>{const r=NU.find(x=>x.id===id);if(r&&r.canRm)r.rm();}};
    return SX;
}
