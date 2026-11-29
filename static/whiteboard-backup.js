(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.DSWhiteboardBackup=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const databaseName='ds-whiteboard-recovery',storeName='operations';
    const copy=value=>structuredClone(value);
    const ordered=rows=>rows.sort((a,b)=>a.created-b.created||a.order-b.order||a.key.localeCompare(b.key));
    function database(factory){
        return new Promise((resolve,reject)=>{
            if(!factory){reject(new Error('Brak dostępu do kopii lokalnej.'));return;}
            const request=factory.open(databaseName,1);
            request.onupgradeneeded=()=>{const store=request.result.createObjectStore(storeName,{keyPath:'key'});store.createIndex('scope','scope');};
            request.onsuccess=()=>resolve(request.result);
            request.onerror=()=>reject(request.error);
            request.onblocked=()=>reject(new Error('Nie udało się otworzyć kopii lokalnej.'));
        });
    }
    function transaction(db,mode,run){
        return new Promise((resolve,reject)=>{
            let value;
            const tx=db.transaction(storeName,mode,mode==='readwrite'?{durability:'strict'}:undefined);
            tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error||new Error('Nie zapisano kopii lokalnej.'));tx.onerror=()=>{};
            try{run(tx.objectStore(storeName),result=>{value=result;});}catch(error){tx.abort();reject(error);}
        });
    }
    function writerId(){
        if(globalThis.navigator?.locks)return crypto.randomUUID();
        const key='dsWhiteboardBackupWriter';
        try{let value=sessionStorage.getItem(key);if(!value){value=crypto.randomUUID();sessionStorage.setItem(key,value);}return value;}
        catch(_error){return crypto.randomUUID();}
    }
    async function open({userId,boardId,writer=writerId(),factory=globalThis.indexedDB,locks=globalThis.navigator?.locks}){
        if(!userId||!boardId)throw new Error('Nieprawidłowa tablica kopii lokalnej.');
        const scope=JSON.stringify([String(userId),boardId]),db=await database(factory),known=new Map(),releases=[];
        let tail=Promise.resolve(),order=0,closed=false;
        const lockName=who=>'ds-whiteboard-backup:'+scope+':'+who;
        async function hold(who){
            if(!locks)return ()=>{};
            return new Promise((resolve,reject)=>{
                let release;const wait=new Promise(done=>{release=done;});
                locks.request(lockName(who),{ifAvailable:true},async lock=>{resolve(lock?release:null);if(lock)await wait;}).catch(reject);
            });
        }
        const read=()=>transaction(db,'readonly',(store,done)=>{const query=store.index('scope').getAll(scope);query.onsuccess=()=>done(query.result);});
        const write=(puts=[],deletes=[])=>{
            const work=tail.then(()=>{if(closed)throw new Error('Kopia lokalna jest zamknięta.');return transaction(db,'readwrite',store=>{deletes.forEach(key=>store.delete(key));puts.forEach(row=>store.put(row));});});
            tail=work.catch(()=>{});return work;
        };
        const rowFor=(action,state='pending')=>{
            const old=known.get(action.op_id);
            return {key:scope+':'+action.op_id,scope,writer,created:old?.created??Date.now(),order:old?.order??++order,state,action:copy(action)};
        };
        try{
            const own=await hold(writer);if(!own)throw new Error('Kopia jest używana w innym oknie.');releases.push(own);
            const candidates=await read(),writers=[...new Set(candidates.map(row=>row.writer))];
            for(const previous of writers){
                if(!locks&&previous!==writer)continue;
                const release=previous===writer?()=>{}:await hold(previous);if(!release)continue;
                try{
                    // Re-read under the writer lock: another tab may already have recovered these operations.
                    const rows=(await read()).filter(row=>row.writer===previous).map(row=>({...row,writer,state:'recovered'}));
                    if(rows.length)await write(rows);
                    rows.forEach(row=>known.set(row.action.op_id,row));
                }finally{release();}
            }
        }catch(error){releases.forEach(release=>release());db.close();throw error;}
        const recovered=()=>ordered([...known.values()].filter(row=>row.state==='recovered'));
        return {
            put(action){const row=rowFor(action);known.set(action.op_id,row);return write([row]);},
            confirm(opId,updated=[]){
                const previous=known.get(opId),rows=updated.map(action=>rowFor(action));
                rows.forEach(row=>known.set(row.action.op_id,row));known.delete(opId);
                return write(rows,previous?[previous.key]:[]);
            },
            reject(actions){const rows=actions.map(action=>rowFor(action,'recovered'));rows.forEach(row=>known.set(row.action.op_id,row));return write(rows);},
            recovered(){return recovered().map(row=>copy(row.action));},
            async take(){const rows=recovered();await write(rows.map(row=>({...row,state:'pending'})));rows.forEach(row=>row.state='pending');return rows.map(row=>copy(row.action));},
            async discard(){const rows=recovered();await write([],rows.map(row=>row.key));rows.forEach(row=>known.delete(row.action.op_id));},
            async close(){await tail;closed=true;db.close();releases.forEach(release=>release());}
        };
    }
    return {open,writerId,databaseName};
});
