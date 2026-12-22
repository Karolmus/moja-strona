(function(){
    "use strict";
    const $ = id => document.getElementById(id);
    const M = window.DSWhiteboardModel;
    const Geometry = window.DSWhiteboardGeometry;
    const Chemistry=window.DSWhiteboardChemistry;
    const Theme=window.DSWhiteboardTheme;
    let darkTheme=Theme.preferred();
    document.documentElement.dataset.boardTheme=darkTheme?'dark':'light';
    const geometryDockMedia=window.matchMedia('(min-width:761px)');
    const access=window.DSWhiteboardAccess;
    const viewMemory=window.DSWhiteboardView.create();
    const lessonTimer=window.DSWhiteboardLessonClock.create(),presenceRequests=new Map();
    let openingView=null,viewReady=false;
    let Ink;
    const inkReady = import('./whiteboard-ink.mjs?v=20261201-short-strokes').then(module=>{Ink=module;});
    const records = new Map(), nodes = new Map(), optimistic = new Map(), images = new Map();
    const renderedValues=new WeakMap(),deferredInk=new Set();
    let inkFlushTimer;
    const photos = new Map();
    const requestedMedia=new WeakSet();
    const formulas = new Map();
    const headers = new Map();
    const graphRenders = new Set();
    const calculators = new Map(), calculatorDrafts = new Map();
    const graphClickDrafts=new Map();
    const sizedTypes = new Set(['image','formula','diagram','rect','ellipse','header']);
    const isMedia = value=>['image','formula','header'].includes(value?.type);
    const toolKeys={z:'line',w:'pen',t:'text',v:'select',e:'eraser',d:'hand',k:'laser'};
    const undo = [], redo = [], queue = [], pointers = new Map();
    const selectionIds=new Set();
    let selectionBox,marquee,lasso,vertexHandles,selectionFrame=0;
    const clientId = crypto.randomUUID();
    const backupWriter=window.DSWhiteboardBackup.writerId(),backupWrites=new WeakMap();
    let backupReady=Promise.resolve(null),backupWarning=false,laser;
    const peerDrafts=new Map(),peerCursors=new Map(),peerPointerMotion=new Map();
    const pointerInput=window.DSWhiteboardPointer.create(),peerTexts=new Map(),peerTextSources=new Map();
    let peerInkFrame=0;
    let live,peerFrames=[],lastPointer=null,lastPointerScreen=null,followTeacher=false,teacherView=null,teacherViewKey='';
    const seenSummons=new Set();
    let pendingSummon=null,imageDropPoint=null;
    let stage, imageLayer, layer, inkLayer, transformer, boardId = "", cursor = 0, generation = 0;
    let tool = "pen", color = "#202631", stroke = 3, selected = null, lineStyle='solid';
    let gesture = null, draft = null, pinch = null, ignoreTouch = false, spaceHeld = false;
    let sending = false, polling = false, stopped = false, online = true, uploads = 0;
    let pollTimer, retryTimer, toastTimer, lastHeartbeat = 0, emptyPolls = 0, pollFailures = 0, writeFailures = 0;
    let historyRepeat,arrowPan;
    let textAt = null, editingText = null,liveTextId=null;
    let textController,textTimer,textSequence=0,textPreview=null;
    let draftFrame=0, pointerFrame=0, viewFrame=0, mathTimer, mathSequence=0, mathPreviewUrl=null, editingFormula=null, mathAt=null;
    let currentUser, isTeacher=false, ownerId=null, students=[], rooms=[], exporting=false, arithmeticLoading;
    let personalBoard=false,documentImporter=null,booting=true;
    let roomPicker,calendar,homeworkPanel,boardBottom=0,boardBottomDirty=true;
    let updateHeaderTime=()=>{};
    let graphEditing=null,graphPreviewTimer,graphPreviewSequence=0;
    let chemistryReturnGeometry=false;
    let isotopeTimer,isotopeSequence=0,isotopePreviewUrl=null,isotopeSaving=false;
    let creatingBoard=false;
    const boardDate=new Intl.DateTimeFormat('pl-PL',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Warsaw'});
    let fitReturn=null,libraryTimer,libraryPolling=false,libraryEpoch=0;
    let libraryBoards=[];
    let boardTop=0,topInitialized=false;
    let restoringGeneration=-1;
    let studentLogoShown=false;
    let placementSelection=null;
    let inlineDraft=false;
    let inlineSaving=false,inlineSession=0;
    let functionRefresh=false;
    let canvasRect=null;
    let materialPanel,materialPoint=null,placingMaterial=false,materialPreviousTool='pen';
    let eraseRevision=0,erasePreview=null,batchRendering=false,paperRefresh=false;
    const clone = value => value === null ? null : structuredClone(value);
    const round = n => Math.round(n * 100) / 100;
    const id = () => crypto.randomUUID();
    const endpoint = () => `/api/boards/${encodeURIComponent(boardId)}`;
    const dirty = () => sending || queue.length > 0 || uploads > 0 || calculatorDrafts.size>0 || graphClickDrafts.size>0 || inlineDraft;
    let connectionErrorShown=false,copyingStudentLink=false,deletingBoard=false,switchingStudent=false;

    function backupError(error){
        console.warn('Whiteboard local backup unavailable',error);
        if(!backupWarning){backupWarning=true;toast('Nie udało się zapisać kopii lokalnej. Zapis na serwerze pozostaje aktywny.');}
    }

    function openBackup(){
        const previous=backupReady,roomGeneration=generation,key=boardId,userId=currentUser.id;
        backupWarning=false;$("backupRecovery").hidden=true;
        backupReady=(async()=>{
            const old=await previous;await old?.close();if(!key)return null;
            const session=await window.DSWhiteboardBackup.open({userId,boardId:key,writer:backupWriter});
            if(roomGeneration!==generation){await session.close();return null;}
            return session;
        })().catch(error=>{if(roomGeneration===generation)backupError(error);return null;});
    }

    function backupAction(action){
        const ready=backupReady,value=clone(action);
        const work=ready.then(session=>session?.put(value)).catch(backupError);backupWrites.set(action,work);return work;
    }

    async function confirmBackup(action,updated){
        try{const session=await backupReady;await session?.confirm(action.op_id,updated);}catch(error){backupError(error);}
    }

    async function backupPrompt(message='Znaleziono niezapisane zmiany.'){
        const ready=backupReady,session=await ready;if(ready!==backupReady||stopped)return;
        $("backupRecovery").hidden=!session?.recovered().length;$("backupMessage").textContent=message;
    }

    async function restoreBackup(){
        if(dirty()){toast('Poczekaj na zapisanie zmian.');return;}
        uploads++;$("restoreBackup").disabled=true;status();
        try{
            const ready=backupReady,session=await ready;if(!session||ready!==backupReady||stopped)return;
            const actions=await session.take();
            for(const action of actions){
                action.mode='normal';action.history=null;queue.push(action);
                if(action.batch)action.items.forEach(item=>optimistic.set(item.id,clone(item.after)));
                else optimistic.set(action.id,clone(action.object));
            }
            batchRendering=true;
            try{for(const key of optimistic.keys())renderObject(key);}
            finally{batchRendering=false;sortNodes(imageLayer);sortNodes(layer);}
            $("backupRecovery").hidden=true;status();drain();
        }catch(error){backupError(error);}
        finally{uploads--;$("restoreBackup").disabled=false;status();}
    }

    async function downloadBackup(){
        const ready=backupReady,key=boardId,session=await ready;if(!session||ready!==backupReady)return;
        const blob=new Blob([JSON.stringify({format:'delta-sigma-whiteboard-recovery',version:1,boardId:key,actions:session.recovered()})],{type:'application/json'});
        const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`kopia-tablicy-${key.slice(0,8)}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
    }

    function toast(message){
        $("boardToast").textContent = message;
        $("boardToast").hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { $("boardToast").hidden = true; }, 4500);
    }

    function status(){
        const needsStudent=isTeacher&&!ownerId;
        if($("workspace").inert!==switchingStudent)$("workspace").inert=switchingStudent;
        $("addFirstStudent").hidden=!isTeacher||Boolean(students.length)||personalBoard;
        $("chooseBoardStudent").hidden=!isTeacher||!creatingBoard||!students.length;
        if(!online&&!connectionErrorShown&&boardId)toast('Brak połączenia. Zmiany zostaną zapisane po jego przywróceniu.');
        connectionErrorShown=!online;
        const disable=(key,value)=>{if($(key).disabled!==value)$(key).disabled=value;};
        disable('undoBoard',!undo.length||switchingStudent);disable('redoBoard',!redo.length||switchingStudent);
        disable('deleteObject',!selected||optimistic.has(selected)||switchingStudent);
        disable('newBoard',needsStudent||switchingStudent);disable('shareBoard',!isTeacher||!ownerId||copyingStudentLink||switchingStudent);
        disable('copyStudentLink',!isTeacher||!ownerId||copyingStudentLink||switchingStudent);
        roomPicker?.students(students,ownerId,copyingStudentLink||switchingStudent);
        disable('boardSelect',!ownerId||switchingStudent||copyingStudentLink);
        disable('showStudentWork',!boardId||!ownerId||switchingStudent);
        disable('showHomework',!boardId||!ownerId||switchingStudent||stopped);
        for(const key of ['insertFormula','insertCalculator','showSheets','showLessons','showExams','markBoardExam'])disable(key,!boardId||stopped);
        disable('insertDocument',!boardId||stopped);
        disable('insertPhonePhoto',!boardId||stopped);
        disable('exportPdf',!boardId||stopped);
        disable('toggleTheme',exporting);
        disable('toggleChemistry',!boardId||stopped||exporting);
        const pdfBusy=String(exporting||restoringGeneration===generation);
        if($("exportPdf").getAttribute('aria-busy')!==pdfBusy)$("exportPdf").setAttribute('aria-busy',pdfBusy);
        disable('fitBoard',!boardId||restoringGeneration===generation);
        updateSummonButton();
        $("boardApp").dataset.pending=String(dirty()||['draw','edit','rotate'].includes(gesture?.type));
    }

    async function request(path, options = {}){
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const fetcher=access.active?access.request:window.apiFetch;
            return await fetcher(path, {...options, signal:controller.signal});
        } catch(error){
            if(error.status === 401 || error.status === 403) lockAccess(access.active?error.message:undefined);
            throw error;
        } finally { clearTimeout(timer); }
    }

    function lockAccess(message,boards=false){
        stopped = true;
        historyRepeat?.stop();
        arrowPan?.stop();
        live?.close();
        clearInterval(libraryTimer);
        clearTimeout(pollTimer);
        clearTimeout(retryTimer);
        $("boardApp").hidden = true;
        $("accessGate").hidden = false;
        $("accessGate").replaceChildren(document.createTextNode(message||"Zaloguj się, aby otworzyć swoje tablice."));
        const link = document.createElement("a");
        link.href = boards?`tablica.html${access.fragment}`:access.active?'index.html':"login.html";
        link.textContent = boards?'Lista tablic':access.active?'Strona główna':"Zaloguj się";
        $("accessGate").append(link);
    }

    function worldPoint(screen = stage.getPointerPosition()){
        return {x:M.clampX(round((screen.x-stage.x())/stage.scaleX())), y:Math.max(boardTop,round((screen.y-stage.y())/stage.scaleY()))};
    }

    function requestView(){
        if(viewFrame||!stage||stopped||exporting)return;
        const roomGeneration=generation;
        viewFrame=requestAnimationFrame(()=>{
            viewFrame=0;
            if(roomGeneration===generation&&!stopped&&!exporting)updateView();
        });
    }

    let gridSignature='';
    function drawGrid(){
        const canvas=$('boardGrid'),scale=stage.scaleX(),ratio=Math.min(2,window.devicePixelRatio||1);
        const hidden=$('workspace').classList.contains('no-grid');
        const signature=[stage.x(),stage.y(),scale,stage.width(),stage.height(),ratio,hidden,darkTheme].join(',');
        if(signature===gridSignature)return;gridSignature=signature;
        const width=Math.ceil(stage.width()*ratio),height=Math.ceil(stage.height()*ratio);
        if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
        const ctx=canvas.getContext('2d');ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,width,height);ctx.scale(ratio,ratio);
        if(hidden)return;
        const left=Math.max(0,stage.x()),right=Math.min(stage.width(),stage.x()+M.boardWidth*scale);
        ctx.save();ctx.beginPath();ctx.rect(left,0,Math.max(0,right-left),stage.height());ctx.clip();ctx.beginPath();
        const step=28*scale;
        for(let i=Math.ceil((left-stage.x())/step);stage.x()+i*step<=right;i++){
            const x=stage.x()+i*step;ctx.moveTo(x,0);ctx.lineTo(x,stage.height());
        }
        for(let i=Math.ceil(-stage.y()/step);stage.y()+i*step<=stage.height();i++){
            const y=stage.y()+i*step;ctx.moveTo(left,y);ctx.lineTo(right,y);
        }
        ctx.strokeStyle=darkTheme?'#2d323a':'#e6ebf1';ctx.lineWidth=1;ctx.stroke();ctx.restore();
    }

    function updateView(){
        if(viewFrame){cancelAnimationFrame(viewFrame);viewFrame=0;}
        stage.x(M.viewX(stage.x(),stage.scaleX(),stage.width()));
        if(!exporting&&restoringGeneration!==generation&&(topInitialized||!openingView)){
            if(boardBottomDirty){
                boardBottom=boardTop;
                nodes.forEach(node=>{if(node.getAttr('boardType')!=='erase'){const box=node.getAttr('worldBounds');boardBottom=Math.max(boardBottom,box.y+box.height);}});
                boardBottomDirty=false;
            }
            stage.y(M.viewY(stage.y(),stage.scaleY(),stage.height(),boardTop,boardBottom,workspaceTop()));
        }
        const scale = stage.scaleX();
        $("boardPaper").style.left=`${stage.x()}px`;$("boardPaper").style.width=`${M.boardWidth*scale}px`;
        drawGrid();
        $("zoomValue").textContent = `${Math.round(scale*100)}%`;
        if(materialPoint)$("insertionMarker").style.transform=`translate(${stage.x()+materialPoint.x*scale-10}px,${stage.y()+materialPoint.y*scale-10}px)`;
        if(imageDropPoint)$("imageDropTarget").style.transform=`translate(${stage.x()+imageDropPoint.x*scale}px,${stage.y()+imageDropPoint.y*scale}px)`;
        calculators.forEach((_widget,key)=>positionCalculator(key));
        const viewport={x:-stage.x()/scale,y:-stage.y()/scale,width:stage.width()/scale,height:stage.height()/scale};
        nodes.forEach((node,key)=>{
            node.visible(!editingSource(key)&&intersects(node.getAttr('worldBounds'),viewport));
            const type=node.getAttr('boardType');
            if(type==='image'||type==='header'||type==='formula')loadPhoto(key,node);
        });
        photos.forEach((_photo,key)=>updatePhoto(key));
        layer.batchDraw();
        imageLayer.batchDraw();
        renderPeerCursors();
        laser?.updateView();
        positionLocalPointer();
        positionInlineEditors();
        if(vertexHandles?.visible()&&gesture?.type!=='vertex-edit')for(const handle of vertexHandles.getChildren())handle.setAttrs({radius:5/scale,strokeWidth:1.5/scale,hitStrokeWidth:16/scale});
        if(isTeacher&&live){
            const top=workspaceTop(),bottom=70;
            live.update({view:{x:round((16-stage.x())/scale),y:round((top-stage.y())/scale),
                width:round(Math.max(1,(stage.width()-32)/scale)),height:round(Math.max(1,(stage.height()-top-bottom)/scale))}});
        }
        rememberBoardView();
    }

    function themedNode(node){return Theme.paint(node,darkTheme&&!exporting);}

    function refreshPaperSurfaces(){
        if(paperRefresh)return;
        paperRefresh=true;queueMicrotask(()=>{
            paperRefresh=false;if(!stage)return;
            const regions=[];
            for(const [key,node] of nodes){
                if(!['image','header'].includes(node.getAttr('boardType')))continue;
                const value=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;if(!value)continue;
                const transform=node.getAbsoluteTransform(stage),points=[{x:0,y:0},{x:value.width,y:0},
                    {x:value.width,y:value.height},{x:0,y:value.height}].map(point=>transform.point(point));
                const xs=points.map(point=>point.x),ys=points.map(point=>point.y),x=Math.min(...xs),y=Math.min(...ys);
                regions.push({points,bounds:{x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}});
            }
            if(Theme.surfaces(regions)&&darkTheme){layer.batchDraw();inkLayer.batchDraw();}
        });
    }

    function refreshDrawingTheme(){
        const dark=darkTheme&&!exporting,labels=[];
        nodes.forEach(node=>{
            if(['image','header','formula','calculator'].includes(node.getAttr('boardType')))return;
            Theme.paint(node,dark);
            for(const label of node.find('.graph-formula')){
                const tex=label.getAttr('themeTex'),color=label.getAttr('themeColor');if(!tex)continue;
                labels.push(formulaFor({tex,fontSize:18,color:Theme.color(color,dark)}).then(image=>{
                    if(label.getParent()&&dark===(darkTheme&&!exporting)){label.image(image);if(!exporting)layer.batchDraw();}
                }));
            }
        });
        if(draft)Theme.paint(draft,dark);
        peerDrafts.forEach(entry=>Theme.paint(entry.node,dark));peerTexts.forEach(entry=>Theme.paint(entry.node,dark));
        if(!exporting){layer?.batchDraw();inkLayer?.batchDraw();}
        return Promise.all(labels);
    }

    function setTheme(dark,persist=false){
        darkTheme=Boolean(dark);document.documentElement.dataset.boardTheme=darkTheme?'dark':'light';
        const button=$("toggleTheme");button.setAttribute('aria-pressed',String(darkTheme));
        const label=darkTheme?'Tryb jasny':'Tryb ciemny';button.setAttribute('aria-label',label);button.dataset.tooltip=label;
        if(persist)try{localStorage.setItem('dsBoardTheme',darkTheme?'dark':'light');}catch(_error){}
        if(!$("textEditor").hidden)$("boardText").style.color=Theme.color(editingText?.before.color||color,darkTheme);
        if(stage){void refreshDrawingTheme().catch(()=>{});renderPeerTexts(peerFrames);drawGrid();}
    }

    function rememberBoardView(){
        if(!viewReady||!boardId||!topInitialized||exporting||restoringGeneration===generation||$("workspace").hidden)return;
        viewMemory.update(window.DSWhiteboardView.capture(stage.position(),stage.scaleX(),{width:stage.width(),left:workspaceLeft(),top:workspaceTop()}));
    }

    function setRememberedView(view){
        stage.scale({x:view.scale,y:view.scale});
        stage.position(window.DSWhiteboardView.position(view,{width:stage.width(),left:workspaceLeft(),top:workspaceTop()}));
    }

    function restoreRememberedView(){
        const view=openingView;openingView=null;
        if(gesture)return false;
        if(view){setRememberedView(view);return true;}
        let last=null;
        for(const record of records.values()){
            if(!record.object||['image','header','erase'].includes(record.object.type))continue;
            if(!last||record.version>last.version)last=record;
        }
        if(!last)return false;
        const box=M.bounds(last.object),scale=stage.scaleX(),top=workspaceTop(),left=workspaceLeft();
        stage.position({x:(left+stage.width())/2-(box.x+box.width/2)*scale,
            y:top+Math.max(1,stage.height()-top-70)/2-(box.y+box.height/2)*scale});
        return true;
    }

    function workspaceTop(){
        const bar=document.querySelector('.board-toolbar'),geometry=$("geometryToolbar"),chemistry=$("chemistryToolbar");
        return Math.max(bar.offsetTop+bar.offsetHeight,isTeacher&&!geometry.hidden&&!sideGeometry()?geometry.offsetTop+geometry.offsetHeight:0,
            !chemistry.hidden?chemistry.offsetTop+chemistry.offsetHeight:0)+18;
    }

    function sideGeometry(){return geometryDockMedia.matches&&$("workspace").dataset.geometryDock==='side';}

    function workspaceLeft(){const panel=$("geometryToolbar");return sideGeometry()&&!panel.hidden?panel.offsetLeft+panel.offsetWidth+12:0;}

    function stopFollowing(){if(!isTeacher){followTeacher=false;$("followTeacher").setAttribute('aria-pressed','false');}}

    function updateSummonButton(){
        const button=$("summonStudent"),disabled=!isTeacher||!boardId||stopped||exporting||!peerFrames.some(frame=>frame.role==='student');
        if(button.disabled!==disabled)button.disabled=disabled;
    }

    function summonStudent(){
        if(!isTeacher||!boardId||stopped||exporting)return;
        const targets=peerFrames.filter(frame=>frame.role==='student').map(frame=>frame.client_id);
        if(!targets.length)return;
        let revision=cursor;for(const record of records.values())revision=Math.max(revision,record.version);
        const top=workspaceTop(),bottom=Math.max(top,stage.height()-Math.max(70,document.querySelector('.zoom-toolbar').offsetHeight+16));
        const center=worldPoint({x:(workspaceLeft()+stage.width())/2,y:(top+bottom)/2});
        live.update({summon:{id:id(),...center,targets,revision}});live.resume();
    }

    function openStudentWork(addHistory=true){
        if(!isTeacher||!boardId||!ownerId||switchingStudent||stopped||$("studentWorkDialog").open)return;
        finishDrawing(true);spaceHeld=false;
        if(addHistory)history.pushState({...history.state,studentWorkBoard:boardId},'');
        $("studentWorkDialog").showModal();
        $("studentWorkFrame").contentWindow.location.replace(`admin.html?board_student=${ownerId}`);
    }

    function closeStudentWork(){
        if($("studentWorkDialog").open)return;
        $("studentWorkFrame").contentWindow.location.replace('about:blank');
        if(history.state?.studentWorkBoard===boardId)history.back();
        $("boardCanvas").focus({preventScroll:true});
    }

    function studentWorkHistoryChanged(){
        if(history.state?.studentWorkBoard===boardId)openStudentWork(false);
        else if($("studentWorkDialog").open)$("studentWorkDialog").close();
    }

    function restoreStudentWorkFrame(){
        if($("studentWorkDialog").open&&$("studentWorkFrame").contentDocument?.URL==='about:blank'){
            $("studentWorkFrame").contentWindow.location.replace(`admin.html?board_student=${ownerId}`);
        }
    }

    function receiveSummons(frames){
        if(isTeacher)return;
        const commands=frames.filter(frame=>['teacher','admin'].includes(frame.role)&&frame.summon?.targets?.includes(clientId))
            .sort((a,b)=>(b.summon_age||0)-(a.summon_age||0));
        for(const frame of commands){
            const command=frame.summon;
            if(seenSummons.has(command.id))continue;
            seenSummons.add(command.id);if(seenSummons.size>64)seenSummons.delete(seenSummons.values().next().value);
            pendingSummon={...command,boardId};
        }
        applyPendingSummon();
    }

    function applyPendingSummon(){
        if(!pendingSummon||pendingSummon.boardId!==boardId||isTeacher||stopped||polling||!topInitialized||gesture||pinch||exporting||inlineDraft||inlineSaving||cursor<pendingSummon.revision)return;
        const point=pendingSummon;pendingSummon=null;stopFollowing();fitReturn=null;setFitLabel(false);
        const scale=stage.scaleX(),top=workspaceTop(),bottom=Math.max(top,stage.height()-Math.max(70,document.querySelector('.zoom-toolbar').offsetHeight+16));
        stage.position({x:stage.width()/2-M.clampX(point.x)*scale,y:(top+bottom)/2-Math.max(boardTop,point.y)*scale});
        updateView();
    }

    function followView(){
        if(isTeacher||!followTeacher||!teacherView||gesture)return;
        const top=workspaceTop(),view=teacherView;
        const scale=Math.max(.15,Math.min(4,(stage.width()-32)/view.width,(stage.height()-top-70)/view.height));
        stage.scale({x:scale,y:scale});
        stage.position({x:stage.width()/2-(view.x+view.width/2)*scale,
            y:top+(stage.height()-top-70)/2-(view.y+view.height/2)*scale});
        updateView();
    }

    function renderPeerCursors(time=performance.now()){
        const present=new Set();let animating=false;
        for(const frame of peerFrames){
            if(!frame.pointer)continue;
            present.add(frame.client_id);
            let cursor=peerCursors.get(frame.client_id);
            if(!cursor){
                cursor=document.createElement('div');cursor.className='board-cursor peer-board-cursor';
                cursor.hidden=true;
                cursor.append(document.createElement('img'),document.createElement('span'));
                cursor.firstChild.alt='';$("boardCursors").appendChild(cursor);peerCursors.set(frame.client_id,cursor);
            }
            const pen=['pen','erase','eraser'].includes(frame.pointer.tool),pointer={...frame.pointer};
            const motion=peerPointerMotion.get(frame.client_id)?.motion.frame(time);
            if(motion){pointer.x=motion.x;pointer.y=motion.y;animating||=!motion.done;}
            const drawing=frame.draft&&peerDrafts.get(frame.draft.id);
            const onInk=pointer.tool==='pen'&&drawing?.object.type==='pen'&&(pointer.drawing||drawing.animating||drawing.settling||!drawing.complete);
            if(onInk&&!drawing.paintedTip)continue;
            cursor.hidden=false;
            if(cursor.dataset.role!==frame.role)cursor.dataset.role=frame.role;
            if(cursor.dataset.drawing!==String(pointer.drawing))cursor.dataset.drawing=String(pointer.drawing);
            if(cursor.dataset.pointerTool!==pointer.tool)cursor.dataset.pointerTool=pointer.tool;
            const icon=['erase','eraser'].includes(pointer.tool)?'eraser':pen?'pencil-cursor':'mouse-pointer-2';
            if(cursor.dataset.icon!==icon){cursor.dataset.icon=icon;cursor.firstChild.src=`static/icons/board/${icon}.svg`;}
            const name=M.firstName(frame.name);
            if(cursor.lastChild.textContent!==name)cursor.lastChild.textContent=name;
            const position=onInk?drawing.paintedTip:{x:stage.x()+pointer.x*stage.scaleX(),y:stage.y()+pointer.y*stage.scaleY()};
            cursor.style.transform=`translate(${position.x-(pointer.tool==='laser'?5:2)}px,${position.y-(pen?22:pointer.tool==='laser'?5:2)}px)`;
        }
        for(const [key,cursor] of peerCursors)if(!present.has(key)){cursor.remove();peerCursors.delete(key);}
        return animating;
    }

    function paintPeerDraft(entry,value,finished=false){
        entry.displayObject=value;entry.node.position({x:value.x,y:value.y});
        entry.pendingTip=value.type==='pen'?{x:value.x+value.points.at(-2),y:value.y+value.points.at(-1)}:null;
        let shape=entry.node.getChildren()[0];
        if(value.type==='pen'&&value.smooth){
            if(!shape||shape.getClassName()!=='Path'){entry.node.destroyChildren();shape=new Konva.Path({fill:value.color,strokeEnabled:false});entry.node.add(shape);}
            Theme.set(shape,'fill',value.color,darkTheme&&!exporting);
            const geometry=Ink.inkGeometry(value,finished);
            shape.data(geometry.path);entry.pendingTip={x:value.x+geometry.tip[0],y:value.y+geometry.tip[1]};
        }else if(['pen','erase','line','arrow'].includes(value.type)&&shape?.points){shape.points(value.points);}
        else {entry.node.destroyChildren();entry.node.add(shapeNode(value));}
    }

    function capturePeerInkPointers(){
        if(exporting||stopped)return;
        // Cursor coordinates belong to the canvas frame that was painted, not queued geometry.
        for(const entry of peerDrafts.values())if(entry.pendingTip&&entry.node.getLayer()===inkLayer){
            entry.paintedTip={x:stage.x()+entry.pendingTip.x*stage.scaleX(),y:stage.y()+entry.pendingTip.y*stage.scaleY()};
        }
        renderPeerCursors();
    }

    function animatePeerInk(time){
        peerInkFrame=0;if(exporting||stopped)return;
        let active=false;const changed=new Set();
        for(const [key,entry] of peerDrafts){
            if(!entry.animating)continue;
            const frame=entry.motion.frame(time);paintPeerDraft(entry,frame.value,entry.complete&&frame.done);
            entry.animating=!frame.done;active||=entry.animating;changed.add(entry.node.getLayer());
            if(frame.done&&entry.settling)finishPeerInk(key,entry);
        }
        active=renderPeerCursors(time)||active;changed.forEach(parent=>parent?.batchDraw());
        if(active)peerInkFrame=requestAnimationFrame(animatePeerInk);
    }

    function finishPeerInk(key,entry){
        peerDrafts.delete(key);entry.node.destroy();renderObject(key);
    }

    function renderPeerTexts(frames){
        const sources=new Map(),present=new Set();let changed=false;
        for(const frame of frames){
            const preview=frame.text;if(!preview||!['admin','teacher'].includes(frame.role))continue;
            const source=preview.source_id,record=source&&records.get(source);
            const editable=record?.object?.type==='text'||record?.object?.type==='formula'&&record.object.textMode;
            if(source?(!editable||record.version!==preview.base_version):records.has(preview.id))continue;
            present.add(frame.client_id);if(source)sources.set(source,preview.base_version);
            let entry=peerTexts.get(frame.client_id);
            if(!entry){entry={node:new Konva.Group({listening:false,name:'peer-text-preview'})};inkLayer.add(entry.node);peerTexts.set(frame.client_id,entry);}
            const signature=JSON.stringify([preview,darkTheme&&!exporting]);if(entry.signature===signature)continue;
            entry.signature=signature;entry.node.position({x:preview.object.x,y:preview.object.y});entry.node.rotation(preview.object.rotation||0);
            if(preview.object.type==='formula'&&!preview.object.tex.trim()){
                entry.node.destroyChildren();if(entry.url)URL.revokeObjectURL(entry.url);entry.url=null;
            }else if(preview.object.type==='formula'){
                const value=preview.object;
                void window.DSWhiteboardMath.render(value.tex,value.fontSize,Theme.color(value.color,darkTheme&&!exporting)).then(async result=>{
                    if(entry.signature!==signature||!entry.node.getParent())return;
                    const url=URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'})),image=new Image();
                    try{image.src=url;await image.decode();
                        if(entry.signature!==signature||!entry.node.getParent())return;
                        if(entry.url)URL.revokeObjectURL(entry.url);entry.url=url;
                        entry.node.destroyChildren();entry.node.add(new Konva.Image({image,width:result.width,height:result.height,listening:false}));inkLayer.batchDraw();
                    }finally{if(entry.url!==url)URL.revokeObjectURL(url);}
                }).catch(()=>{});
            }else{if(entry.url)URL.revokeObjectURL(entry.url);entry.url=null;entry.node.destroyChildren();entry.node.add(shapeNode(preview.object));}
            changed=true;
        }
        for(const [key,entry] of peerTexts)if(!present.has(key)){entry.node.destroy();if(entry.url)URL.revokeObjectURL(entry.url);peerTexts.delete(key);changed=true;}
        const affected=new Set([...peerTextSources.keys(),...sources.keys()]),previous=new Map(peerTextSources);
        peerTextSources.clear();sources.forEach((value,key)=>peerTextSources.set(key,value));
        for(const key of affected)if(previous.get(key)!==sources.get(key))renderObject(key);
        if(changed)inkLayer.batchDraw();
    }

    function renderLiveFrames(frames=peerFrames){
        peerFrames=frames;
        updateSummonButton();receiveSummons(frames);
        if(exporting)return;
        renderPeerTexts(frames);
        laser?.receive(frames);
        const now=Date.now(),tick=performance.now();let maskDirty=false;const changedLayers=new Set();
        const pointers=new Set();
        for(const frame of frames){
            if(!frame.pointer)continue;
            pointers.add(frame.client_id);const previous=peerPointerMotion.get(frame.client_id),signature=JSON.stringify(frame.pointer);
            if(previous?.signature===signature)continue;
            const motion=previous?.motion||window.DSWhiteboardRemoteInk.pointer(frame.pointer,tick);
            if(previous)motion.update(frame.pointer,tick);
            peerPointerMotion.set(frame.client_id,{motion,signature});
        }
        for(const key of peerPointerMotion.keys())if(!pointers.has(key))peerPointerMotion.delete(key);
        for(const frame of frames){
            const draft=frame.draft;
            if(frame.cancelled&&peerDrafts.has(frame.cancelled)){const old=peerDrafts.get(frame.cancelled);maskDirty||=old.object.type==='erase';changedLayers.add(old.node.getLayer());if(old.settling)finishPeerInk(frame.cancelled,old);else{old.node.destroy();peerDrafts.delete(frame.cancelled);}}
            if(!draft||records.has(draft.id)||optimistic.has(draft.id))continue;
            const signature=JSON.stringify([draft.object,draft.complete]),previous=peerDrafts.get(draft.id);
            if(previous?.signature===signature){previous.expires=now+4000;continue;}
            maskDirty||=draft.object.type==='erase';
            const parent=draft.object.type==='erase'?layer:inkLayer;
            const entry=previous||{node:new Konva.Group({listening:false,name:'peer-draft',draftId:draft.id})};
            if(entry.node.getLayer()!==parent){changedLayers.add(entry.node.getLayer());entry.node.moveTo(parent);}
            entry.cadence??=window.DSWhiteboardRemoteInk.cadence();
            const duration=draft.complete?80:entry.cadence(tick);
            Object.assign(entry,{object:draft.object,signature,expires:now+4000,receivedAt:tick,complete:draft.complete});
            if(draft.object.type==='pen'){
                if(entry.motion)entry.motion.update(draft.object,tick,duration);
                else entry.motion=window.DSWhiteboardRemoteInk.create(draft.object,tick,duration);
                const frame=entry.motion.frame(tick);entry.animating=!frame.done;paintPeerDraft(entry,frame.value,draft.complete&&frame.done);
            }else{entry.motion=null;entry.animating=false;paintPeerDraft(entry,draft.object,draft.complete);}
            changedLayers.add(parent);peerDrafts.set(draft.id,entry);
        }
        for(const [key,draft] of peerDrafts){
            if(records.has(key)&&(!draft.settling||records.get(key).object!==draft.object)||optimistic.has(key)||draft.expires<now){
                maskDirty||=draft.object.type==='erase';changedLayers.add(draft.node.getLayer());
                if(draft.settling)finishPeerInk(key,draft);else{draft.node.destroy();peerDrafts.delete(key);}
            }
        }
        const presenter=frames.filter(frame=>['admin','teacher'].includes(frame.role)&&frame.view).sort((a,b)=>b.updated-a.updated)[0];
        if(presenter){
            teacherView=presenter.view;
            const key=JSON.stringify(teacherView);
            if(key!==teacherViewKey){teacherViewKey=key;followView();}
        }
        const movingPointers=renderPeerCursors(tick);if(maskDirty)refreshMasks();
        changedLayers.forEach(parent=>parent?.batchDraw());
        if(!peerInkFrame&&(movingPointers||[...peerDrafts.values()].some(entry=>entry.animating)))peerInkFrame=requestAnimationFrame(animatePeerInk);
    }

    function trackPointer(event){
        if(!stage||!boardId)return;
        const sample=pointerInput.sample(event,gesture);if(!sample)return;
        const rect=gesture?.rect||canvasRect||stage.container().getBoundingClientRect();
        if(sample.clientX<rect.left||sample.clientX>rect.right||sample.clientY<rect.top||sample.clientY>rect.bottom){
            lastPointer=null;lastPointerScreen=null;$("localBoardCursor").hidden=true;live?.update({pointer:null});return;
        }
        lastPointerScreen={x:sample.clientX-rect.left,y:sample.clientY-rect.top,pointerType:sample.pointerType};
        if(!pointerFrame)pointerFrame=requestAnimationFrame(()=>{pointerFrame=0;positionLocalPointer();});
    }

    function bindMiddlePan(){
        const canvas=stage.container();let middle=null;
        canvas.addEventListener('pointerdown',event=>{
            if(event.button!==1||!boardId||stopped)return;
            event.preventDefault();event.stopImmediatePropagation();finishDrawing(true);stopFollowing();
            middle={pointer:event.pointerId,x:event.clientX,y:event.clientY,position:stage.position()};
            gesture={type:'middle-pan'};canvas.setPointerCapture(event.pointerId);updateToolCursor();
            $("localBoardCursor").hidden=true;live?.update({pointer:null});
        },true);
        canvas.addEventListener('pointermove',event=>{
            if(!middle||middle.pointer!==event.pointerId)return;
            event.preventDefault();event.stopImmediatePropagation();
            stage.position({x:middle.position.x+event.clientX-middle.x,y:middle.position.y+event.clientY-middle.y});requestView();
        },true);
        const end=event=>{
            if(!middle||middle.pointer!==event.pointerId)return;
            event.preventDefault();event.stopImmediatePropagation();middle=null;gesture=null;
            if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
            trackPointer(event);setTool(tool,true);status();
        };
        canvas.addEventListener('pointerup',end,true);canvas.addEventListener('pointercancel',end,true);canvas.addEventListener('lostpointercapture',end,true);
        canvas.addEventListener('auxclick',event=>{if(event.button===1)event.preventDefault();});
        window.addEventListener('blur',()=>{middle=null;});
    }

    function positionLocalPointer(){
        if(!lastPointerScreen||!boardId)return;
        if(pinch||pointers.size>1){$("localBoardCursor").hidden=true;live?.update({pointer:null});return;}
        if(!$("textEditor").hidden||!$("mathEditor").hidden){$("localBoardCursor").hidden=true;live?.update({pointer:null});return;}
        if(gesture?.type==='middle-pan'){$("localBoardCursor").hidden=true;return;}
        const {x,y,pointerType}=lastPointerScreen;
        const pointer={x:round((x-stage.x())/stage.scaleX()),y:round((y-stage.y())/stage.scaleY()),
            tool:tool.startsWith('diagram:')?'diagram':tool,color,drawing:['draw','laser'].includes(gesture?.type)};
        lastPointer=pointer;live?.update({pointer});
        const local=$("localBoardCursor"),eraser=tool==='erase'||tool==='eraser',pen=tool==='pen'||eraser;
        local.dataset.pointerTool=tool;
        const icon=eraser?'eraser':'pencil-cursor';
        if(local.dataset.icon!==icon){local.dataset.icon=icon;local.firstChild.src=`static/icons/board/${icon}.svg`;}
        const hidden=(!pen&&tool!=='laser')||pointerType==='touch';
        if(local.hidden&&!hidden)updateToolCursor();
        local.hidden=hidden;
        const size=`${Math.max(8,stroke*4)*stage.scaleX()}px`;
        if(eraser&&local.style.getPropertyValue('--eraser-size')!==size)local.style.setProperty('--eraser-size',size);
        local.style.transform=tool==='laser'?`translate(${x-5}px,${y-5}px)`:eraser?`translate(${x-12}px,${y-12}px)`:`translate(${x-2}px,${y-22}px)`;
    }

    function publishDraft(drawing,value,complete=false){
        const now=performance.now();
        if(!complete&&drawing.lastPublished!==undefined&&now-drawing.lastPublished<40)return;
        drawing.lastPublished=now;
        live?.update({draft:{id:drawing.draftId,object:window.DSWhiteboardLive.preview(value),complete},cancelled:null});
    }

    function intersects(a,b){return !a||a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;}

    function updatePhoto(key){
        const photo = photos.get(key), node = nodes.get(key);
        const value = optimistic.has(key) ? optimistic.get(key) : records.get(key)?.object;
        if(['image','header'].includes(value?.type))refreshPaperSurfaces();
        if(!photo || !node || !value) return;
        const visible=node.isVisible?.()!==false;
        if(photo.hidden===visible)photo.hidden=!visible;
        if(!visible)return;
        const scale = stage.scaleX();
        const vector=value.type==='header';
        const angle=node.rotation()*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),sx=vector?1:scale*node.scaleX(),sy=vector?1:scale*node.scaleY();
        photo.style.width = `${value.width*(vector?scale*node.scaleX():1)}px`;
        photo.style.height = `${value.height*(vector?scale*node.scaleY():1)}px`;
        photo.style.zIndex = String(records.get(key)?.order || 0);
        photo.style.transform = `matrix(${c*sx},${s*sx},${-s*sy},${c*sy},${stage.x()+node.x()*scale},${stage.y()+node.y()*scale})`;
        photoMask(key);
    }

    function eraseObjects(){
        const result=[];
        records.forEach((record,key)=>{
            const value=optimistic.has(key)?optimistic.get(key):record.object;
            if(value?.type==='erase')result.push({object:value,order:record.order});
        });
        optimistic.forEach((value,key)=>{if(!records.has(key)&&value?.type==='erase')result.push({object:value,order:Infinity});});
        if(erasePreview)result.push({object:erasePreview,order:Infinity});
        peerDrafts.forEach(draft=>{if(draft.object.type==='erase')result.push({object:draft.object,order:Infinity});});
        return result;
    }

    function photoMask(key){
        const photo=photos.get(key),value=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;
        if(!photo||!value)return;
        const signature=[eraseRevision,value.x,value.y,value.width,value.height,value.rotation||0].join(':');
        if(photo.dataset.maskSignature===signature)return;
        photo.dataset.maskSignature=signature;
        const svg=window.DSWhiteboardEraser.svg(value,eraseObjects(),records.get(key)?.order||Infinity);
        photo.style.maskImage=svg?`url("data:image/svg+xml,${encodeURIComponent(svg)}")`:'';
        photo.style.maskMode='luminance';photo.style.maskSize='100% 100%';
    }

    function refreshMasks(preview=null){erasePreview=preview;eraseRevision++;photos.forEach((_photo,key)=>photoMask(key));}

    function maskedMedia(value,image,order){
        const entries=window.DSWhiteboardEraser.overlapping(value,eraseObjects(),order);
        if(!entries.length)return image;
        const canvas=document.createElement('canvas');canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;
        const context=canvas.getContext('2d');context.drawImage(image,0,0);
        context.scale(canvas.width/value.width,canvas.height/value.height);window.DSWhiteboardEraser.paint(context,value,entries);
        return canvas;
    }

    function zoomTo(scale, anchor = {x:stage.width()/2, y:stage.height()/2}, deferred = false){
        stopFollowing();
        const view = M.zoomAround(stage.position(),stage.scaleX(),scale,anchor);
        stage.scale({x:view.scale,y:view.scale});
        stage.position({x:view.x,y:view.y});
        if(deferred)requestView();else updateView();
    }

    function deselect(){
        selected = null;
        selectionIds.clear();selectionBox?.hide();
        transformer.nodes([]);
        vertexHandles?.hide();$("solidSettings").hidden=true;$("shapeSettings").hidden=true;
        updateGraphScale();
        status();
    }

    function updateGraphScale(){
        const value=optimistic.has(selected)?optimistic.get(selected):records.get(selected)?.object;
        const show=selectionIds.size===1&&isTeacher&&value?.type==='diagram'&&value.shape==='axes'&&$("graphEditor").hidden;
        $("axesSettings").hidden=!show;
        if(!show)return;
        $("axisScaleTitle").textContent=value.expression?`Skala ${value.functionName||'f'}(x)`:'Skala zaznaczonego wykresu';
        $("axisXLabel").textContent=value.xUnit==='pi'?'X (π)':'X';
        $("axisXStep").value=value.xStep||1;$("axisYStep").value=value.yStep||1;
        $("axisXStep").disabled=$("axisYStep").disabled=optimistic.has(selected);
        for(const [id,field,fallback] of [['axisXName','xAxisLabel','x'],['axisYName','yAxisLabel','y']]){
            const input=$(id);if(document.activeElement!==input)input.value=value[field]||fallback;input.disabled=optimistic.has(selected)||stopped;
        }
    }

    function select(objectId){
        if(!selectionIds.has(objectId)){
            selectionIds.clear();M.linkedSelection(records,[objectId]).forEach(key=>selectionIds.add(key));
        }
        selected = objectId;
        updateSelection();
    }

    function updateSelection(){
        for(const key of selectionIds)if(!nodes.has(key))selectionIds.delete(key);
        if(!selectionIds.size){deselect();return;}
        if(!selectionIds.has(selected))selected=selectionIds.values().next().value;
        const objectId=selected;
        const node = nodes.get(objectId), value = optimistic.has(objectId)?optimistic.get(objectId):records.get(objectId)?.object;
        updateGraphScale();
        transformer.enabledAnchors(selectionIds.size>1||!sizedTypes.has(value?.type)?[]:value?.type==='formula'
            ||value?.type==='diagram'&&(['square','cube','sphere'].includes(value.shape)||Chemistry.has(value.shape))
            ? ['top-left','top-right','bottom-left','bottom-right']
            : ['top-left','top-center','top-right','middle-left','middle-right','bottom-left','bottom-center','bottom-right']);
        const ready=[...selectionIds].every(key=>!optimistic.has(key)&&records.get(key)?.object);
        transformer.nodes([...selectionIds].map(key=>nodes.get(key)));transformer.listening(ready);
        const rect=selectionBounds();
        transformer.rotateAnchorOffset(stage.y()+rect.y*stage.scaleY()-workspaceTop()<40?-30:30);
        selectionBox.setAttrs({...rect,visible:selectionIds.size>1||selectionIds.has(placementSelection)});selectionBox.moveToTop();transformer.moveToTop();
        updateVertexHandles();updateSolidSettings();updateShapeSettings();
        if(['pen','line','arrow','rect','ellipse','diagram'].includes(value?.type)){
            const widths=[1,2,3,4,6,8,12];stroke=value.stroke||2;
            $("strokeWidth").value=widths.reduce((best,n,i)=>Math.abs(n-stroke)<Math.abs(widths[best]-stroke)?i:best,0);
            $("strokeValue").textContent=String(stroke);$("strokeWidth").setAttribute('aria-valuetext',String(stroke));
        }
        status();
    }

    function updateVertexHandles(){
        if(!vertexHandles||gesture?.type==='vertex-edit')return;
        vertexHandles.destroyChildren();vertexHandles.hide();
        const value=optimistic.has(selected)?optimistic.get(selected):records.get(selected)?.object,points=value?.type==='diagram'?Geometry.vertices(value.shape,value):null;
        if(!points||selectionIds.size!==1||stopped||exporting)return;
        vertexHandles.setAttrs({x:value.x,y:value.y,rotation:value.rotation||0,visible:true,listening:!optimistic.has(selected)});
        const scale=stage.scaleX();
        for(let i=0;i<points.length;i+=2){
            const handle=new Konva.Circle({x:points[i]*value.width,y:points[i+1]*value.height,radius:5/scale,stroke:'#2563eb',strokeWidth:1.5/scale,fill:'white',hitStrokeWidth:16/scale,draggable:true,name:'vertex-handle'});
            handle.on('dragstart',()=>beginVertexEdit(i,handle));handle.on('dragmove',moveVertexEdit);handle.on('dragend',finishVertexEdit);
            vertexHandles.add(handle);
        }
        vertexHandles.moveToTop();
    }

    function beginVertexEdit(index,handle){
        const record=records.get(selected);if(!record?.object||optimistic.has(selected)||stopped||exporting)return;
        const node=nodes.get(selected);stopFollowing();
        gesture={type:'vertex-edit',id:selected,before:clone(record.object),version:record.version,index,handle,parent:node.getLayer(),vertices:Geometry.vertices(record.object.shape,record.object)};
        transformer.nodes([]);selectionBox.hide();
        if(!eraseObjects().length){node.moveTo(inkLayer);gesture.parent.batchDraw();}
    }

    function moveVertexEdit(){
        const edit=gesture;if(edit?.type!=='vertex-edit')return;
        const p=edit.handle.position();edit.vertices[edit.index]=p.x/edit.before.width;edit.vertices[edit.index+1]=p.y/edit.before.height;
        edit.changed=true;
        const node=nodes.get(edit.id);node.destroyChildren();node.add(shapeNode({...edit.before,vertices:edit.vertices}));node.getLayer().batchDraw();
    }

    function finishVertexEdit(){
        const edit=gesture;if(edit?.type!=='vertex-edit')return;gesture=null;
        nodes.get(edit.id)?.moveTo(edit.parent);inkLayer.batchDraw();
        try{
            if(edit.cancelled||!edit.changed){renderObject(edit.id,true);updateSelection();return;}
            const after=M.fitTransform([{before:edit.before,after:M.reshapeFigure(edit.before,edit.vertices)}])[0].after;
            commit(edit.id,after,edit.before,edit.version);
        }catch(error){renderObject(edit.id,true);updateSelection();toast(error.message);}
    }

    function updateSolidSettings(){
        const value=optimistic.get(selected)||records.get(selected)?.object,panel=$("solidSettings");
        const roundSolid=value?.type==='diagram'&&['cylinder','cone','sphere'].includes(value.shape),boxSolid=value?.type==='diagram'&&['cube','cuboid'].includes(value.shape);
        const circle=value?.type==='ellipse',quad=value?.type==='rect'||value?.type==='diagram'&&['square','diamond','parallelogram','trapezoid','right-trapezoid','plane'].includes(value.shape);
        const heightFigure=value?.type==='rect'||value?.type==='diagram'&&Geometry.heightShapes.includes(value.shape);
        panel.hidden=selectionIds.size!==1||!roundSolid&&!boxSolid&&!circle&&!quad&&!heightFigure||exporting;
        if(panel.hidden)return;
        $("solidRadiusLabel").hidden=!roundSolid&&!circle;$("solidHeightLabel").hidden=!heightFigure&&(!roundSolid||value.shape==='sphere');$("solidDiagonalLabel").hidden=!boxSolid&&!quad;
        $("solidDiagonalLabel").querySelector('span').textContent=quad?'Przekątna 1':'Przekątna';$("solidDiagonal2Label").hidden=!quad;$("solidPerspectiveLabel").hidden=!boxSolid;
        $("solidRadius").checked=Boolean(value.showRadius??value.dimensions);$("solidHeight").checked=Boolean(value.showHeight??value.dimensions);$("solidDiagonal").checked=Boolean(value.diagonal);
        $("solidDiagonal2").checked=Boolean(value.diagonal2);$("solidPerspective").checked=value.perspective==='left';
        for(const field of panel.querySelectorAll('input'))field.disabled=optimistic.has(selected)||stopped;
        positionSolidSettings();
    }

    function updateShapeSettings(){
        const value=optimistic.get(selected)||records.get(selected)?.object,panel=$("shapeSettings");
        const vector=value?.type==='arrow'&&Boolean(value.vectorName),sector=value?.type==='diagram'&&value.shape==='sector';
        panel.hidden=selectionIds.size!==1||!vector&&!sector||exporting||Boolean(gesture);
        if(panel.hidden)return;
        $("vectorFields").hidden=!vector;$("sectorFields").hidden=!sector;
        if(panel.dataset.object!==selected||!panel.contains(document.activeElement)){
            panel.dataset.object=selected;$("shapeSettingsError").textContent='';
            $("vectorName").value=value.vectorName||'v';$("vectorX").value=value.vectorCoordinates?.[0]||'';$("vectorY").value=value.vectorCoordinates?.[1]||'';
            $("sectorAngle").value=value.sectorAngle??90;$("sectorShowAngle").checked=Boolean(value.showAngle);
        }
        for(const field of panel.querySelectorAll('input,button'))field.disabled=optimistic.has(selected)||stopped;
        $("vectorName").required=vector;$("sectorAngle").required=sector;$("sectorAngle").disabled=!sector||optimistic.has(selected)||stopped;
        positionSolidSettings('shapeSettings');
    }

    function submitShapeSettings(event){
        event.preventDefault();const record=records.get(selected);if(!record?.object||optimistic.has(selected)||stopped||exporting)return;
        try{
            const value=clone(record.object);
            if(value.type==='arrow'&&value.vectorName){
                delete value.vectorCoordinates;Object.assign(value,M.vectorDetails($("vectorName").value,[$("vectorX").value,$("vectorY").value]));
            }else if(value.type==='diagram'&&value.shape==='sector'){
                if(!$("sectorAngle").reportValidity())return;
                value.sectorAngle=Number($("sectorAngle").value);value.showAngle=$("sectorShowAngle").checked;
            }else return;
            $("shapeSettingsError").textContent='';commit(selected,value,record.object,record.version);
        }catch(error){$("shapeSettingsError").textContent=error.message;positionSolidSettings('shapeSettings');}
    }

    function positionSolidSettings(id='solidSettings'){
        const panel=$(id),node=nodes.get(selected);if(panel.hidden||!node||!stage)return;
        const rect=node.getClientRect(),width=panel.offsetWidth;
        panel.style.left=`${Math.max(8,Math.min(stage.width()-width-8,rect.x+rect.width/2-width/2))}px`;
        panel.style.top=`${Math.max(workspaceTop()+4,Math.min(stage.height()-panel.offsetHeight-65,rect.y+rect.height+10))}px`;
    }

    function selectionBounds(){
        let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
        selectionIds.forEach(key=>{const node=nodes.get(key);if(!node)return;const r=node.getClientRect({relativeTo:stage});x=Math.min(x,r.x);y=Math.min(y,r.y);right=Math.max(right,r.x+r.width);bottom=Math.max(bottom,r.y+r.height);});
        return {x,y,width:right-x,height:bottom-y};
    }

    function beginSelectionMove(point){
        if(stopped||exporting||uploads||inlineDraft||switchingStudent)return;
        const items=[];
        for(const key of selectionIds){
            const pending=optimistic.has(key)?[...queue].reverse().find(action=>actionTouches(action,key)):null;
            if(optimistic.has(key)&&(!placementSelection||!pending))return;
            const before=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;if(!before)return;
            items.push({id:key,before:clone(before),version:pending?0:records.get(key).version,...(pending?{dependsOn:pending.op_id}:{})});
        }
        let left=Infinity,right=-Infinity,top=Infinity;
        items.forEach(item=>{const r=M.bounds(item.before);left=Math.min(left,r.x);right=Math.max(right,r.x+r.width);top=Math.min(top,r.y);});
        gesture={type:'selection-move',start:point,last:point,items,left,right,top,box:selectionBounds(),dx:0,dy:0,parents:new Map()};
        vertexHandles.hide();$("solidSettings").hidden=true;$("shapeSettings").hidden=true;
        transformer.nodes([]);status();
        // Keep the stationary board untouched while moving the selected objects.
        if(!eraseObjects().length){
            items.forEach(item=>{const node=nodes.get(item.id);gesture.parents.set(item.id,node.getLayer());node.moveTo(inkLayer);});
            selectionBox.moveTo(inkLayer);selectionBox.moveToTop();
            imageLayer.batchDraw();layer.batchDraw();
        }
    }

    function moveSelection(point){
        gesture.last=point;
        if(!selectionFrame)selectionFrame=requestAnimationFrame(()=>{selectionFrame=0;renderSelectionMove();});
    }

    function paintInputFrame(update,parents){
        const automatic=Konva.autoDrawEnabled;
        Konva.autoDrawEnabled=false;
        try{
            update();
            // Movement is already frame-batched; a second frame queue adds input latency.
            for(const parent of new Set(parents))parent?.draw();
        }finally{Konva.autoDrawEnabled=automatic;}
    }

    function renderSelectionMove(){
        const move=gesture;
        if(move?.type!=='selection-move')return;
        paintInputFrame(()=>{
            const point=move.last;
            const moved=Math.hypot(point.x-move.start.x,point.y-move.start.y)*stage.scaleX()>=3;
            move.dx=moved?round(Math.max(-move.left,Math.min(M.boardWidth-move.right,point.x-move.start.x))):0;
            move.dy=moved?round(Math.max(boardTop-move.top,point.y-move.start.y)):0;
            const anchor=move.items.find(item=>item.before.type==='diagram'&&['axes','number-line'].includes(item.before.shape)&&!item.before.rotation);
            if(anchor&&moved){
                const snapped=M.snapDiagram({...anchor.before,x:anchor.before.x+move.dx,y:anchor.before.y+move.dy},boardTop);
                move.dx=round(Math.max(-move.left,Math.min(M.boardWidth-move.right,snapped.x-anchor.before.x)));
                move.dy=round(Math.max(boardTop-move.top,snapped.y-anchor.before.y));
            }
            move.items.forEach(({id,before})=>{const node=nodes.get(id);if(node)node.position({x:before.x+move.dx,y:before.y+move.dy});updatePhoto(id);positionCalculator(id);});
            selectionBox.setAttrs({...move.box,x:move.box.x+move.dx,y:move.box.y+move.dy,visible:true});selectionBox.moveToTop();
        },move.parents.size?[inkLayer]:[imageLayer,layer]);
    }

    function commitMove(items,dx,dy,mode='normal',history=null){
        if(!dx&&!dy)return;
        const action={batch:true,op_id:id(),dx,dy,mode,history,items:items.map(item=>({...item,after:{...item.before,x:round(item.before.x+dx),y:round(item.before.y+dy)}}))};
        commitBatch(action);
    }

    function commitTransform(items,mode='normal',history=null){
        const fitted=M.fitTransform(items);
        if(fitted.every(item=>JSON.stringify(item.before)===JSON.stringify(item.after))){fitted.forEach(item=>renderObject(item.id));updateSelection();return;}
        const action={batch:true,transform:true,op_id:id(),mode,history,items:fitted};
        commitBatch(action);
    }

    function commitBatch(action){
        if(!action.items.length)return;
        action.items.forEach(item=>optimistic.set(item.id,clone(item.after)));
        batchRendering=true;
        try{action.items.forEach(item=>renderObject(item.id));}
        finally{batchRendering=false;sortNodes(imageLayer);sortNodes(layer);}
        queue.push(action);backupAction(action);updateSelection();status();drain();
    }

    function recolorSelection(next){
        if(!boardId||stopped||exporting||switchingStudent||gesture||uploads||inlineDraft||!/^#[0-9a-f]{6}$/i.test(next))return;
        const items=[];
        for(const key of selectionIds){
            const before=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;
            if(!before||!['pen','line','arrow','rect','ellipse','text','formula','diagram'].includes(before.type))continue;
            const axes=before.type==='diagram'&&before.shape==='axes';
            if(before.color===next&&(!axes||before.curveColor===next))continue;
            const pending=optimistic.has(key)?[...queue].reverse().find(action=>actionTouches(action,key)):null;
            if(optimistic.has(key)&&!pending){toast('Poczekaj na zapisanie zaznaczenia.');return;}
            items.push({id:key,before:clone(before),after:{...clone(before),color:next,...(axes?{curveColor:next}:{})},
                version:pending?0:records.get(key).version,...(pending?{dependsOn:pending.op_id}:{})});
        }
        commitBatch({batch:true,style:true,op_id:id(),mode:'normal',history:null,items});
    }

    function resizeSelection(next){
        if(!boardId||stopped||exporting||switchingStudent||gesture||uploads||inlineDraft||!Number.isFinite(next)||next<.5||next>20)return;
        const items=[];
        for(const key of selectionIds){
            const before=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;
            if(!before||!['pen','line','arrow','rect','ellipse','diagram'].includes(before.type)||before.stroke===next)continue;
            const pending=optimistic.has(key)?[...queue].reverse().find(action=>actionTouches(action,key)):null;
            if(optimistic.has(key)&&!pending){toast('Poczekaj na zapisanie zaznaczenia.');return;}
            items.push({id:key,before:clone(before),after:{...clone(before),stroke:next},version:pending?0:records.get(key).version,...(pending?{dependsOn:pending.op_id}:{})});
        }
        commitBatch({batch:true,style:true,styleProperty:'stroke',op_id:id(),mode:'normal',history:null,items});
    }

    function beginRotation(){
        if(transformer.getActiveAnchor()!=='rotater')return;
        gesture={type:'rotate',items:[...selectionIds].map(key=>({id:key,before:clone(records.get(key).object),version:records.get(key).version})),parents:new Map()};
        vertexHandles.hide();$("solidSettings").hidden=true;$("shapeSettings").hidden=true;
        selectionBox.hide();status();
        if(!eraseObjects().length){
            gesture.items.forEach(item=>{const node=nodes.get(item.id);gesture.parents.set(item.id,node.getLayer());node.moveTo(inkLayer);});
            gesture.transformerLayer=transformer.getLayer();transformer.moveTo(inkLayer);
            imageLayer.batchDraw();layer.batchDraw();
        }
    }

    function finishRotation(event){
        if(gesture?.type!=='rotate')return;
        const edit=gesture;gesture=null;
        if(edit.transformerLayer){
            edit.parents.forEach((parent,key)=>nodes.get(key)?.moveTo(parent));transformer.moveTo(edit.transformerLayer);
            sortNodes(imageLayer);sortNodes(layer);inkLayer.batchDraw();
        }
        try{
            if(edit.cancelled||event?.evt?.type==='touchcancel'){edit.items.forEach(item=>renderObject(item.id));updateSelection();return;}
            commitTransform(edit.items.map(item=>{const node=nodes.get(item.id),after={...item.before,x:round(node.x()),y:round(node.y())},angle=M.rotation(node.rotation());if(angle)after.rotation=angle;else delete after.rotation;return {...item,after};}));
        }catch(error){edit.items.forEach(item=>renderObject(item.id));updateSelection();toast(error.message);}
        finally{status();}
    }

    function updateToolCursor(){
        const canvas=stage.container(),grabbing=gesture?.type==='middle-pan';
        const custom=Boolean(boardId&&!grabbing&&['pen','erase','eraser','laser'].includes(tool));
        canvas.dataset.customCursor=String(custom);
        if(stage.content&&(tool!=='select'||grabbing||!boardId))stage.content.style.cursor='';
        canvas.style.cursor = !boardId ? 'default'
            : grabbing ? 'grabbing' : custom ? 'none'
            : tool === "hand" ? "grab" : tool === "select" ? "default" : "crosshair";
        if(!boardId)$("localBoardCursor").hidden=true;
    }

    function setTool(value,keepPlacement=false){
        if(!isTeacher&&value==='text')return;
        const placed=keepPlacement?placementSelection:null;placementSelection=null;
        if(value!=='pen')flushInk(true);
        tool = value;
        deselect();
        document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed",String(b.dataset.tool===tool)));
        $("toggleGeometry").classList.toggle('is-active',['line','arrow','vector','rect','circle','ellipse'].includes(tool)||tool.startsWith('diagram:'));
        updateToolCursor();
        nodes.forEach(node => node.draggable(false));
        const hitTesting=tool==='select'||tool==='eraser';
        layer.listening(hitTesting);imageLayer.listening(hitTesting);
        if(!['pen','erase'].includes(tool))$("localBoardCursor").hidden=true;
        positionLocalPointer();
        layer.draw();
        if(placed&&nodes.has(placed)){placementSelection=placed;select(placed);}
    }

    function selectPlacement(key){setTool('select');placementSelection=key;select(key);}

    function selectAll(){
        if(!boardId||stopped||exporting||!prepareInline())return;
        finishDrawing(true);closeInlineEditors();stopFollowing();setTool('select');
        for(const key of nodes.keys())if(optimistic.has(key)?optimistic.get(key):records.get(key)?.object)selectionIds.add(key);
        updateSelection();layer.batchDraw();
    }

    function chooseTool(value){
        if(!prepareInline())return;
        if(value==='diagram:axes'&&isTeacher)insertGraph();
        else{setTool(value);if(value==='text')focusInlineTools();}
    }

    function insertGraph(){
        if(!boardId||stopped)return;
        closeInlineEditors();
        const key=id(),value={type:'diagram',shape:'axes',color,stroke:2,...graphPosition(448,392),width:448,height:392,xStep:1,yStep:1,functionRefs:{}};
        commit(key,value);revealGraph(value);
        selectPlacement(key);
    }

    function graphPosition(width,height){
        const center=worldPoint({x:(workspaceLeft()+stage.width())/2,y:(workspaceTop()+stage.height()-70)/2});
        const origin={x:Math.max(0,Math.min(M.boardWidth-width,M.snap(center.x-width/2))),y:Math.max(boardTop,M.snap(center.y-height/2))};
        const bounds=[...nodes.values()].map(node=>node.getAttr('worldBounds'));
        const columns=Math.max(1,Math.floor(stage.width()/stage.scaleX()/(width+56)));
        for(let i=0;i<64;i++){
            const position={x:origin.x+(i%columns)*(width+56),y:origin.y+Math.floor(i/columns)*(height+56)};
            const padded={x:position.x-20,y:position.y-20,width:width+40,height:height+40};
            if(position.x+width<=M.boardWidth&&!bounds.some(rect=>intersects(rect,padded)))return M.snapDiagram({type:'diagram',shape:'axes',width,height,...position},boardTop);
        }
        const bottom=bounds.reduce((max,r)=>Math.max(max,r.y+r.height),origin.y);
        return M.snapDiagram({type:'diagram',shape:'axes',width,height,x:origin.x,y:Math.ceil((bottom+56)/28)*28},boardTop);
    }

    function revealGraph(value){
        const scale=stage.scaleX(),top=workspaceTop(),left=workspaceLeft(),x=stage.x()+value.x*scale,y=stage.y()+value.y*scale;
        if(x<left+16||x+value.width*scale>stage.width()-16||y<top||y+value.height*scale>stage.height()-70){
            stage.position({x:(left+stage.width()-value.width*scale)/2-value.x*scale,y:top+12-value.y*scale});updateView();
        }
    }

    function graphValues(){
        const values=new Map();
        for(const key of new Set([...records.keys(),...optimistic.keys()])){
            const value=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;
            if(value?.shape==='axes')values.set(key,value);
        }
        return values;
    }

    function functionDefinitions(key,value){return M.graphDefinitions(graphValues(),key,value);}

    const functionKey=value=>value?.shape==='axes'?JSON.stringify(M.graphFunctions(value)):null;

    function refreshFunctions(){
        if(functionRefresh)return;
        functionRefresh=true;queueMicrotask(()=>{
            functionRefresh=false;
            records.forEach((record,key)=>{if(record.object?.shape==='axes'&&record.object.expression)renderObject(key,true);});
        });
    }

    async function insertFunctionPreset(kind){
        if(!isTeacher||!boardId||stopped)return;
        if(!prepareInline())return;
        const expression={sin:'sin(x)',cos:'cos(x)',tan:'tan(x)',cot:'cot(x)',homographic:'1/x',exponential:'2^x',logarithmic:'log(x,2)'}[kind];
        if(!expression)return;
        const trig=['sin','cos','tan','cot'].includes(kind),unitRange=['sin','cos'].includes(kind),height=unitRange?224:trig?280:392;
        const roomGeneration=generation;
        uploads++;status();
        try{
            await window.DSWhiteboardFunctions.ensure();if(roomGeneration!==generation)return;
            const functionName='f';
            const key=id(),value={type:'diagram',shape:'axes',...graphPosition(448,height),
                width:448,height,color:'#202631',stroke:2,xStep:trig?0.25:1,yStep:unitRange?.25:trig?.5:1,...(trig?{xUnit:'pi'}:{}),functionName,functionRefs:{},expression};
            commit(key,value);revealGraph(value);selectPlacement(key);toggleGeometry(false);
            openGraph({id:key,before:clone(value),version:0});
        }catch(error){toast(error.message);}
        finally{uploads--;status();}
    }

    async function insertPolynomial(mode){
        if(!isTeacher||!boardId||stopped||!prepareInline())return;
        try{
            const expression=M.graphExpression(mode,M.graphParameters(mode).defaults);
            const functionName='f';
            const key=id(),value={type:'diagram',shape:'axes',color:'#202631',stroke:2,...graphPosition(448,392),
                width:448,height:392,xStep:1,yStep:1,functionName,functionRefs:{},expression};
            commit(key,value);revealGraph(value);selectPlacement(key);toggleGeometry(false);
            openGraph({id:key,before:clone(value),version:0});
        }catch(error){toast(error.message);}
    }

    function graphModeChanged(keepExpression=false){
        const mode=$("graphMode").value;
        if(keepExpression&&mode==='custom'&&$("graphMode").dataset.previousMode!=='custom'){
            try{$("graphExpression").value=M.graphDisplayExpression(M.graphExpression($("graphMode").dataset.previousMode,['graphA','graphB','graphC','graphD'].map(key=>$(key).value)));}catch(_error){}
        }
        const parameters=M.graphParameters(mode);
        $("graphA").maxLength=mode==='polynomial'?180:24;
        if(keepExpression&&mode!=='custom'&&mode!==$("graphMode").dataset.previousMode){
            ['graphA','graphB','graphC','graphD'].forEach((key,i)=>{$(key).value=parameters.defaults[i]||'0';});
        }
        $("graphMode").dataset.previousMode=mode;
        $("graphPreview").replaceChildren();
        $("graphCoefficients").hidden=mode==='custom';$("graphExpression").hidden=mode!=='custom';
        ['graphA','graphB','graphC','graphD'].forEach((key,i)=>{
            const label=parameters?.labels[i];$(key+'Label').hidden=!label;$(key).required=Boolean(label);
            $(key+'Name').textContent=label||'';$(key).setAttribute('aria-label',i===0&&['exponential','logarithmic'].includes(mode)?'Podstawa a':`Współczynnik ${label||''}`);
        });
        $("graphAbsolute").hidden=mode!=='custom';
        $("graphPresetExpression").hidden=mode==='custom';
        $("graphPresetExpression").replaceChildren();
        if(parameters)window.DSWhiteboardMath.render(parameters.tex,20).then(rendered=>{
            if($("graphMode").value===mode)$("graphPresetExpression").innerHTML=rendered.svg;
        }).catch(()=>{});
        previewGraph();
        positionInlineEditors();
    }

    function previewGraph(){
        const sequence=++graphPreviewSequence;clearTimeout(graphPreviewTimer);
        graphPreviewTimer=setTimeout(async()=>{
            try{
                const expression=$("graphMode").value==='custom'?$("graphExpression").value.trim():M.graphExpression($("graphMode").value,['graphA','graphB','graphC','graphD'].map(key=>$(key).value));
                if(!expression){$("graphPreview").replaceChildren();return;}
                await window.DSWhiteboardFunctions.ensure();
                const before=graphEditing?.before,definitions=before?functionDefinitions(graphEditing.id,before):{};
                const compiled=window.DSWhiteboardFunctions.compile(expression,definitions,$("graphName").value);
                const display=window.DSWhiteboardFunctions.compile(M.graphDisplayExpression(compiled.expression),definitions,$("graphName").value);
                const rendered=await window.DSWhiteboardMath.render(`${$("graphName").value}(x)=${display.tex}`,22);
                if(sequence===graphPreviewSequence)$("graphPreview").innerHTML=rendered.svg;
            }catch(_error){if(sequence===graphPreviewSequence)$("graphPreview").replaceChildren();}
        },120);
    }

    function openGraph(editing=null){
        if(!boardId||stopped||!isTeacher||!editing)return;
        if(!prepareInline())return;closeInlineEditors();
        graphEditing=editing;
        showGraphFunction(0);
        $("graphEditor").hidden=false;updateGraphScale();positionInlineEditors();
        $($("graphMode").value==='custom'?'graphExpression':'graphA').focus();
    }

    function showGraphFunction(index){
        if(!graphEditing)return;
        if(inlineDraft){$("graphError").textContent='Najpierw zastosuj zmiany.';return;}
        const editing=graphEditing,functions=M.graphFunctions(editing.before),entry=functions[index]||{functionName:M.nextFunctionName(editing.before),expression:'',functionRefs:{}};
        if(index>functions.length||index>=12)return;
        graphEditing.index=index;
        $("graphFunctionTabs").replaceChildren();
        functions.forEach((fn,i)=>{
            const tab=document.createElement('button');tab.type='button';tab.dataset.functionIndex=i;tab.textContent=`${fn.functionName}(x)`;
            tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(index===i));tab.tabIndex=index===i?0:-1;
            $("graphFunctionTabs").appendChild(tab);
        });
        $("addGraphFunction").disabled=functions.length>=12;
        let definitions={},definitionError='';
        $("graphName").value=entry.functionName||'f';
        try{definitions=functionDefinitions(editing.id,editing.before);}
        catch(error){definitionError=error.message;}
        $("graphXStepLabel").textContent=editing?.before.xUnit==='pi'?'Skala X (π)':'Skala X';
        $("graphDefinitions").replaceChildren();
        Object.entries(definitions).filter(([name])=>name!==$("graphName").value).forEach(([name,expression])=>{
            const label=document.createElement('span');$("graphDefinitions").appendChild(label);
            window.DSWhiteboardFunctions.ensure().then(()=>window.DSWhiteboardMath.render(`${name}(x)=${window.DSWhiteboardFunctions.compile(expression,definitions,name).tex}`,18))
                .then(rendered=>{if(label.isConnected)label.innerHTML=rendered.svg;}).catch(()=>{});
        });
        $("graphExpression").value=M.graphDisplayExpression(entry.expression||'');
        const preset=M.graphPreset(entry.expression);
        $("graphMode").value=preset.mode;
        ['graphA','graphB','graphC','graphD'].forEach((key,i)=>{$(key).value=preset.coefficients[i]||'0';});
        graphModeChanged();
        $("graphXStep").value=editing?.before.xStep||axisStep('axisXStep');
        $("graphYStep").value=editing?.before.yStep||axisStep('axisYStep');
        $("graphError").textContent=definitionError;positionInlineEditors();
        $(preset.mode==='custom'?'graphExpression':'graphA').focus();
    }

    async function submitGraph(event){
        event.preventDefault();if(!$("graphForm").reportValidity())return;
        const button=$("submitGraph"),roomGeneration=generation,editing=graphEditing;
        button.disabled=true;$("graphError").textContent='';uploads++;status();
        try{
            let expression=$("graphMode").value==='custom'?$("graphExpression").value.trim():M.graphExpression($("graphMode").value,['graphA','graphB','graphC','graphD'].map(key=>$(key).value));
            const prefixed=/^([a-df-wyz])\s*\(\s*x\s*\)\s*=/.exec(expression.replace(/^\$|\$$/g,''));
            if(prefixed&&prefixed[1]!==$("graphName").value)throw new Error('Oznaczenie przed wzorem nie pasuje do wybranej funkcji.');
            if(expression){await window.DSWhiteboardFunctions.ensure();expression=window.DSWhiteboardFunctions.normalize(expression);}
            const functionName=$("graphName").value,before=editing.before,functions=M.graphFunctions(before),index=editing.index||0;
            if(functions.some((fn,i)=>i!==index&&fn.functionName===functionName))throw new Error('To oznaczenie funkcji jest już używane.');
            const entry=functions[index]||{functionRefs:{}},scoped=Object.hasOwn(entry,'functionRefs')||functions.length>1;
            const refs=scoped&&expression?M.bindFunctionRefs(graphValues(),editing.id,entry,expression,functionName):null;
            if(expression)functions[index]={functionName,expression,...(scoped?{functionRefs:refs}:{})};else functions.splice(index,1);
            let value=M.withGraphFunctions(before,functions);
            const definitions=functionDefinitions(editing.id,value);
            if(!scoped&&expression&&!value.functions?.length&&Object.hasOwn(definitions,functionName))throw new Error('To oznaczenie funkcji jest już używane.');
            for(const fn of functions)fn.expression=window.DSWhiteboardFunctions.compile(fn.expression,definitions,fn.functionName).expression;
            value=M.withGraphFunctions(value,functions);
            if(roomGeneration!==generation||$("graphEditor").hidden)return;
            const center=worldPoint({x:stage.width()/2,y:(workspaceTop()+stage.height()-70)/2});
            value={...value,type:'diagram',shape:'axes',color:before?.color||color,stroke:2,
                x:before?.x??M.snap(center.x-224),y:before?.y??Math.max(boardTop,M.snap(center.y-196)),width:before?.width||448,height:before?.height||392,
                xStep:Number($("graphXStep").value),yStep:Number($("graphYStep").value)};
            const key=editing?.id||id(),record=records.get(key);
            if(optimistic.has(key))throw new Error('Poczekaj na zapisanie wykresu.');
            const placed=placementSelection===key;
            commit(key,value,before||null,editing?.version||record?.version||0);
            closeInlineEditors();if(placed)selectPlacement(key);else{setTool('select');select(key);}
        }catch(error){$("graphError").textContent=$("graphMode").value!=='custom'||/^(Poczekaj|To oznaczenie|Oznaczenie przed|Kilka wykresów|Najpierw|Nie znaleziono|Powiązane|Cykliczna)/.test(error.message)?error.message:'Sprawdź wzór funkcji.';}
        finally{button.disabled=false;uploads--;status();}
    }

    async function imageFor(imageId){
        if(images.has(imageId)) return images.get(imageId).promise;
        const currentGeneration = generation;
        const entry = {url:null,promise:null};
        entry.promise = (async () => {
            const blob = await (access.active?access.blob(`${endpoint()}/images/${imageId}`):window.apiFetchBlob(`${endpoint()}/images/${imageId}`));
            if(currentGeneration !== generation) throw new Error("Zmieniono tablicę.");
            entry.url = URL.createObjectURL(blob);
            const image = new Image();
            image.src = entry.url;
            await image.decode();
            if(currentGeneration !== generation) throw new Error("Zmieniono tablicę.");
            return image;
        })().catch(error => {
            if(entry.url) URL.revokeObjectURL(entry.url);
            if(images.get(imageId) === entry) images.delete(imageId);
            throw error;
        });
        images.set(imageId,entry);
        return entry.promise;
    }

    async function formulaFor(value){
        const key=JSON.stringify([value.tex,value.fontSize,value.color]);
        if(formulas.has(key)) return formulas.get(key).promise;
        const entry={url:null,promise:null}, roomGeneration=generation;
        entry.promise=(async()=>{
            const result=await window.DSWhiteboardMath.render(value.tex,value.fontSize,value.color);
            if(roomGeneration!==generation) throw new Error('Zmieniono tablicę.');
            entry.url=URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'}));
            const image=new Image();image.src=entry.url;await image.decode();
            return image;
        })().catch(error=>{
            if(entry.url) URL.revokeObjectURL(entry.url);
            if(formulas.get(key)===entry) formulas.delete(key);
            throw error;
        });
        formulas.set(key,entry);
        return entry.promise;
    }

    function loadPhoto(key,node){
        const value=optimistic.has(key)?optimistic.get(key):records.get(key)?.object;
        if(!isMedia(value)||requestedMedia.has(node))return;
        const scale=stage.scaleX(),margin=280/scale;
        if(!intersects(node.getAttr('worldBounds'),{x:-stage.x()/scale-margin,y:-stage.y()/scale-margin,width:stage.width()/scale+2*margin,height:stage.height()/scale+2*margin}))return;
        requestedMedia.add(node);
        mediaFor(value).then(image=>{
            if(nodes.get(key)!==node)return;
            const photo=photos.get(key)||document.createElement("img");
            photo.dataset.type=value.type;
            photo.alt=value.type==='formula'?'Wzór matematyczny':value.type==='header'?value.title:'Zdjęcie zadania';
            if(photo.src!==image.src)photo.src=image.src;
            if(!photos.has(key))$("boardImages").appendChild(photo);
            photos.set(key,photo);photo.hidden=editingSource(key);updatePhoto(key);
            node.getChildren()[0].strokeEnabled(false);imageLayer.batchDraw();
        }).catch(()=>{if(nodes.get(key)===node)toast(value.type==='formula'?'Nie udało się wyświetlić wzoru.':'Nie udało się wczytać zdjęcia.');});
    }

    async function headerFor(value){
        const key=JSON.stringify([value.width,value.height,value.title,value.topic,value.maxPoints,value.section,value.course]);
        if(headers.has(key))return headers.get(key).promise;
        const entry={url:URL.createObjectURL(new Blob([window.DSWhiteboardHeader.svg(value)],{type:'image/svg+xml'})),promise:null};
        entry.promise=(async()=>{const image=new Image();image.src=entry.url;await image.decode();return image;})().catch(error=>{
            URL.revokeObjectURL(entry.url);if(headers.get(key)===entry)headers.delete(key);throw error;
        });
        headers.set(key,entry);return entry.promise;
    }

    const mediaFor = value=>value.type==='formula' ? formulaFor(value) : value.type==='header'?headerFor(value):imageFor(value.imageId);

    function renderParticipants(members){
        const root=$("participants");root.replaceChildren();
        root.dataset.count=members.length;root.title=members.map(member=>member.name).join(', ');
        members.slice(0,3).forEach(member=>{
            const badge=document.createElement('span');badge.className='participant';
            badge.title=`${member.name}${member.role==='admin'?' - nauczyciel':''}`;
            const dot=document.createElement('span');dot.className='participant-dot';
            const name=document.createElement('span');name.textContent=member.name;
            badge.append(dot,name);root.appendChild(badge);
        });
        if(members.length>3){const more=document.createElement('span');more.textContent=`+${members.length-3}`;root.appendChild(more);}
    }

    function axisStep(field){const value=Number($(field).value);return Number.isFinite(value)&&value>=.01&&value<=100000?value:1;}

    function calculatorNode(value){
        const mode=value.mode||'arithmetic',advanced=mode!=='arithmetic',group=new Konva.Group({clipX:0,clipY:0,clipWidth:248,clipHeight:362});
        group.add(new Konva.Rect({width:248,height:362,fill:'#edf1f5',stroke:'#bcc8d4',cornerRadius:6}));
        group.add(new Konva.Rect({x:12,y:44,width:224,height:65,fill:'#f3f6f9',cornerRadius:4}));
        if(advanced){
            const definition=calculatorModes()[mode],width=212/definition.fields.length;
            group.add(new Konva.Text({x:42,y:16,width:164,height:16,text:definition.name,fontSize:10,fill:'#657084',align:'center',wrap:'none',ellipsis:true}));
            definition.fields.forEach(([key,label],i)=>{
                group.add(new Konva.Text({x:18+i*width,y:46,width:width-4,height:12,text:label,fontSize:9,fill:'#657084'}));
                group.add(new Konva.Text({x:18+i*width,y:58,width:width-4,height:20,text:value.params?.[key]||'0',fontFamily:'Courier New',fontSize:16,fill:'#202631',align:'right',wrap:'none',ellipsis:true}));
            });
        }else group.add(new Konva.Text({x:18,y:48,width:212,height:26,wrap:'none',ellipsis:true,text:value.expression||'0',fontFamily:'Courier New',fontSize:22,fill:'#657084',align:'right'}));
        if(!advanced||!value.resultTex)group.add(new Konva.Text({x:18,y:76,width:212,height:33,wrap:'none',ellipsis:true,text:value.result||'',fontFamily:'Courier New',fontStyle:'bold',fontSize:28,fill:'#202631',align:'right'}));
        calculatorKeys(mode).forEach((key,i)=>{
            const x=12+(i%4)*57,y=122+Math.floor(i/4)*38,width=key==='='?224:53;
            group.add(new Konva.Rect({x,y,width,height:33,fill:key==='='?'#dceffc':'#f3f6f9',cornerRadius:4}));
            group.add(new Konva.Text({x,y,width,height:33,text:key==='C'?'AC':key==='prev'?'‹':key==='next'?'›':key,fontFamily:'Arial',fontSize:key==='C'?13:21,fill:'#202631',align:'center',verticalAlign:'middle'}));
        });
        return group;
    }

    function calculatorKeys(mode='arithmetic'){return mode==='arithmetic'?['C','⌫','%','√','7','8','9','÷','4','5','6','×','1','2','3','−','±','0',',','+','=']:['C','⌫','prev','next','7','8','9','/','4','5','6','−','1','2','3','±','00','0',',','+','='];}

    function calculatorKeyAppearance(key){
        const symbols={C:['','Wyczyść wszystko'],'⌫':['delete','Usuń cyfrę'],'%':['percent','Procent'],'√':['radical','Pierwiastek kwadratowy'],
            '÷':['divide','Podziel'],'/':['divide','Ułamek'],'×':['x','Pomnóż'],'−':['minus','Odejmij'],'±':['diff','Zmień znak'],'+':['plus','Dodaj'],'=':['equal','Oblicz'],prev:['chevron-left','Poprzednie pole'],next:['chevron-left','Następne pole']};
        const [icon,label]=symbols[key]||['',key===','?'Przecinek':key];
        return {icon,label,text:key==='C'?'AC':key};
    }

    function calculatorKeyboardKey(event){
        if(event.isComposing||event.ctrlKey||event.metaKey||event.altKey)return null;
        if(/^[0-9]$/.test(event.key))return event.key;
        const aliases={Enter:'=','=':'=',Backspace:'⌫',Delete:'C',Escape:'C',c:'C',C:'C',
            '+':'+','-':'−','−':'−','*':'×','×':'×','/':'÷','÷':'÷',',':',','.':',','%':'%','√':'√'};
        if(Object.hasOwn(aliases,event.key))return aliases[event.key];
        if(event.key&&event.key!=='Unidentified')return null;
        const digit=/^Numpad([0-9])$/.exec(event.code);if(digit)return digit[1];
        const keypad={NumpadAdd:'+',NumpadSubtract:'−',NumpadMultiply:'×',NumpadDivide:'÷',NumpadDecimal:',',NumpadComma:',',NumpadEnter:'=',NumpadEqual:'='};
        return Object.hasOwn(keypad,event.code)?keypad[event.code]:null;
    }

    function calculatorModes(){return {
        arithmetic:{name:'Podstawowy',fields:[]},binomial:{name:'Symbol Newtona',fields:[['n','n'],['k','k']]},
        newton:{name:'Dwumian Newtona (x + b)ⁿ',fields:[['b','b'],['n','n']]},
        bernoulli:{name:'Schemat Bernoulliego',fields:[['n','n'],['k','k'],['p','p']]},
        compound:{name:'Procent składany',fields:[['capital','Kapitał'],['p','p (%)'],['n','n']]},
        quadratic:{name:'Równanie kwadratowe',fields:[['a','a'],['b','b'],['c','c']]}
    };}

    function calculatorModeView(key,widget,value){
        const mode=value.mode||'arithmetic',advanced=mode!=='arithmetic',definition=calculatorModes()[mode];
        widget.style.width='248px';widget.style.height='362px';
        widget.querySelector('.calculator-mode-label').textContent=advanced?definition.name:'';
        if(widget.dataset.keysMode!==mode){widget.dataset.keysMode=mode;widget.renderKeys(mode);}
        widget.querySelector('.calculator-input').hidden=advanced;widget.querySelector('.calculator-result').hidden=advanced;
        const form=widget.querySelector('.calculator-advanced');form.hidden=!advanced;
        if(!advanced){widget.dataset.mode=mode;return;}
        const fields=form.querySelector('.calculator-advanced-fields');
        if(widget.dataset.mode!==mode){
            widget.dataset.mode=mode;fields.replaceChildren();fields.style.gridTemplateColumns=`repeat(${definition.fields.length},minmax(0,1fr))`;
            widget.dataset.parameter=definition.fields[0][0];
            definition.fields.forEach(([name,label])=>{
                const wrapper=document.createElement('label');wrapper.textContent=label;
                const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.maxLength=40;input.dataset.parameter=name;input.setAttribute('aria-label',`${definition.name}: ${label}`);
                input.addEventListener('input',()=>{
                    const next={...calculatorValue(key),params:{...calculatorValue(key).params,[name]:input.value},result:'',resultTex:''};
                    queueCalculator(key,next,['params:'+name,'result','resultTex']);calculatorModeView(key,widget,next);
                });wrapper.appendChild(input);fields.appendChild(wrapper);
            });
        }
        fields.querySelectorAll('input').forEach(input=>{const text=value.params?.[input.dataset.parameter]||'';if(input.value!==text)input.value=text;});
        fields.querySelectorAll('label').forEach(label=>label.classList.toggle('is-active',label.querySelector('input').dataset.parameter===widget.dataset.parameter));
        const output=form.querySelector('output'),tex=value.resultTex||'';
        if(output.dataset.tex===tex&&output.dataset.result===value.result)return;
        if(output.dataset.url){URL.revokeObjectURL(output.dataset.url);delete output.dataset.url;}
        output.dataset.tex=tex;output.dataset.result=value.result;output.textContent=value.result||'';
        if(tex)window.DSWhiteboardMath.render(tex,22,'#202631').then(result=>{
            if(output.dataset.tex!==tex||!output.isConnected)return;
            const url=URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'}));output.dataset.url=url;
            const image=document.createElement('img'),scale=Math.min(1,31/result.height);image.src=url;image.alt=value.result;image.width=result.width*scale;image.height=result.height*scale;output.replaceChildren(image);
        }).catch(()=>{});
    }

    function ensureArithmetic(){
        if(!arithmeticLoading)arithmeticLoading=new Promise((resolve,reject)=>{
            if(window.DeltaSigmaMath){resolve();return;}
            const script=document.createElement('script');script.src='static/lib/mathjs/answers.min.js?v=15.2.0-board-percent';
            script.onload=resolve;script.onerror=()=>{arithmeticLoading=null;reject(new Error('Nie udało się wczytać kalkulatora.'));};
            document.head.appendChild(script);
        });
        return arithmeticLoading;
    }

    function calculatorValue(key){return calculatorDrafts.get(key)?.value||optimistic.get(key)||records.get(key)?.object;}

    function positionCalculator(key){
        const widget=calculators.get(key),value=calculatorValue(key);
        if(!widget||!value)return;
        const scale=stage.scaleX();
        const node=nodes.get(key),x=node?.x()??value.x,y=node?.y()??value.y;
        const angle=(node?.rotation()??value.rotation??0)*Math.PI/180,c=Math.cos(angle)*scale,s=Math.sin(angle)*scale;
        widget.style.transform=`matrix(${c},${s},${-s},${c},${stage.x()+x*scale},${stage.y()+y*scale})`;
    }

    function queueCalculator(key,value,fields=['expression','result']){
        const previous=calculatorDrafts.get(key);if(previous)clearTimeout(previous.timer);
        const draft={value,timer:null,fields:new Set([...(previous?.fields||[]),...fields])};calculatorDrafts.set(key,draft);
        const flush=()=>{
            if(optimistic.has(key)){draft.timer=setTimeout(flush,120);return;}
            if(stopped||!records.get(key)?.object){calculatorDrafts.delete(key);status();return;}
            calculatorDrafts.delete(key);
            const record=records.get(key);
            const fields=[...draft.fields],next=window.DSWhiteboardCalculatorState.merge(record.object,value,fields);
            if(next)commit(key,next,record.object,record.version,'normal',null,fields);
            else updateCalculator(key,record.object);
            status();
        };
        draft.timer=setTimeout(flush,220);status();
    }

    function updateCalculator(key,value){
        let widget=calculators.get(key);
        if(!widget){
            widget=document.createElement('section');widget.className='shared-calculator';widget.tabIndex=0;widget.setAttribute('aria-label','Kalkulator współdzielony');
            const header=document.createElement('div');header.className='calculator-heading';
            const close=document.createElement('button');close.className='icon-button';close.setAttribute('aria-label','Usuń kalkulator');
            close.dataset.tooltip='Usuń kalkulator';
            const icon=document.createElement('img');icon.src='static/icons/board/x.svg';icon.alt='';close.appendChild(icon);
            close.addEventListener('click',()=>{if(optimistic.has(key)||calculatorDrafts.has(key))return;const record=records.get(key);commit(key,null,record.object,record.version);});
            const modeButton=document.createElement('button');modeButton.className='icon-button';modeButton.setAttribute('aria-label','Wybierz funkcję kalkulatora');modeButton.dataset.tooltip='Wybierz funkcję kalkulatora';modeButton.setAttribute('aria-expanded','false');
            const modeIcon=document.createElement('img');modeIcon.src='static/icons/board/square-function.svg';modeIcon.alt='';modeButton.appendChild(modeIcon);
            const menu=document.createElement('div');menu.className='calculator-menu';menu.hidden=true;
            modeButton.addEventListener('click',()=>{menu.hidden=!menu.hidden;modeButton.setAttribute('aria-expanded',String(!menu.hidden));});
            Object.entries(calculatorModes()).forEach(([mode,definition])=>{
                const button=document.createElement('button');button.textContent=definition.name;
                button.addEventListener('click',()=>{
                    const next={...calculatorValue(key),mode,width:248,height:362,params:{},result:'',resultTex:''};
                    queueCalculator(key,next,['mode','width','height','params','result','resultTex']);calculatorModeView(key,widget,next);menu.hidden=true;modeButton.setAttribute('aria-expanded','false');
                    (mode==='arithmetic'?widget:widget.querySelector('.calculator-advanced input'))?.focus({preventScroll:true});
                });menu.appendChild(button);
            });
            const modeLabel=document.createElement('span');modeLabel.className='calculator-mode-label';header.append(modeButton,modeLabel,close);
            const input=document.createElement('input');input.className='calculator-input';input.maxLength=180;input.setAttribute('aria-label','Wyrażenie kalkulatora');input.autocomplete='off';input.inputMode='decimal';
            const output=document.createElement('output');output.className='calculator-result';output.setAttribute('aria-label','Wynik kalkulatora');
            const keys=document.createElement('div');keys.className='calculator-keys';
            const advanced=document.createElement('form');advanced.className='calculator-advanced';advanced.hidden=true;
            const fields=document.createElement('div');fields.className='calculator-advanced-fields';
            const advancedResult=document.createElement('output');advancedResult.setAttribute('aria-label','Wynik kalkulatora zaawansowanego');
            const compute=document.createElement('button');compute.type='submit';compute.hidden=true;
            advanced.append(fields,advancedResult,compute);
            advanced.addEventListener('submit',async event=>{
                event.preventDefault();if(compute.disabled)return;compute.disabled=true;keys.querySelector('.equals').disabled=true;
                const before=calculatorValue(key),signature=JSON.stringify([before.mode,before.params]);
                try {
                    const result=await request(`${endpoint()}/calculate`,{method:'POST',body:JSON.stringify({mode:before.mode,params:before.params})});
                    if(signature!==JSON.stringify([calculatorValue(key)?.mode,calculatorValue(key)?.params]))return;
                    const next={...calculatorValue(key),...result};queueCalculator(key,next,['result','resultTex']);calculatorModeView(key,widget,next);
                }catch(error){advancedResult.textContent=error.message;}
                finally {compute.disabled=false;keys.querySelector('.equals').disabled=false;}
            });
            let calculation=0;
            const edit=expression=>{calculation++;const value={...calculatorValue(key),expression:expression.slice(0,180),result:''};input.value=value.expression;output.textContent='';queueCalculator(key,value);};
            const calculate=async()=>{
                const expression=input.value,sequence=++calculation;
                const current=()=>widget.isConnected&&sequence===calculation&&input.value===expression&&(calculatorValue(key)?.mode||'arithmetic')==='arithmetic';
                try {
                    await ensureArithmetic();
                    if(!current())return;
                    const result=window.DeltaSigmaMath.evaluate(expression);
                    const value={...calculatorValue(key),expression,result:Number(result.toPrecision(12)).toString().replace('.',',')};
                    output.textContent=value.result;queueCalculator(key,value);
                }catch(_error){if(current()){output.textContent='Sprawdź zapis';queueCalculator(key,{...calculatorValue(key),expression,result:'Sprawdź zapis'});}}
            };
            input.addEventListener('input',()=>edit(input.value));
            const pressAdvanced=label=>{
                const inputs=[...fields.querySelectorAll('input')],index=Math.max(0,inputs.findIndex(input=>input.dataset.parameter===widget.dataset.parameter)),field=inputs[index];if(!field)return;
                if(label==='='){advanced.requestSubmit();return;}
                if(label==='prev'||label==='next'){inputs[(index+(label==='next'?1:inputs.length-1))%inputs.length].focus({preventScroll:true});return;}
                if(label==='C'){for(const input of inputs){input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}return;}
                let text=field.value,start=field.selectionStart??text.length,end=field.selectionEnd??start;
                if(label==='⌫'){if(start===end)start=Math.max(0,start-1);text=text.slice(0,start)+text.slice(end);}
                else if(label==='±'){text=text.startsWith('-')?text.slice(1):'-'+text;start=end=text.length;}
                else{const insertion=label==='−'?'-':label;if(!/^(?:[0-9]+|[,+/\-])$/.test(insertion))return;text=text.slice(0,start)+insertion+text.slice(end);start+=insertion.length;}
                field.value=text.slice(0,40);field.dispatchEvent(new Event('input',{bubbles:true}));field.setSelectionRange(start,start);
            };
            fields.addEventListener('focusin',event=>{if(event.target.dataset.parameter){widget.dataset.parameter=event.target.dataset.parameter;calculatorModeView(key,widget,calculatorValue(key));}});
            const press=async label=>{
                if((calculatorValue(key)?.mode||'arithmetic')!=='arithmetic'){pressAdvanced(label);return;}
                if(label==='='){calculate();return;}
                if(label==='√'||label==='%'){
                    const before=input.value,expression=output.textContent&&output.textContent!=='Sprawdź zapis'?output.textContent:before;
                    try{
                        await ensureArithmetic();if(!widget.isConnected||input.value!==before)return;
                        edit(window.DeltaSigmaMath.calculatorUnary(expression||'0',label));calculate();
                    }catch(_error){output.textContent='Sprawdź zapis';queueCalculator(key,{...calculatorValue(key),expression:input.value,result:'Sprawdź zapis'});}
                    return;
                }
                let expression=input.value;
                let start=input.selectionStart??expression.length,end=input.selectionEnd??start;
                if(output.textContent&&output.textContent!=='Sprawdź zapis'&&label!=='C'){
                    expression=/^[0-9,]$/.test(label)?'':output.textContent;start=end=expression.length;
                }
                if(label==='C')expression='';
                else if(label==='⌫'){
                    if(start===end)start=Math.max(0,start-1);
                    edit(expression.slice(0,start)+expression.slice(end));input.setSelectionRange(start,start);return;
                }
                else if(label==='±')expression=expression.startsWith('-')?expression.slice(1):'-'+expression;
                else {
                    const insertion=({'÷':'/','×':'*','−':'-'}[label]||label);
                    expression=expression.slice(0,start)+insertion+expression.slice(end);edit(expression);
                    input.setSelectionRange(start+insertion.length,start+insertion.length);return;
                }
                edit(expression);input.setSelectionRange(expression.length,expression.length);
            };
            widget.addEventListener('keydown',event=>{
                const mode=calculatorValue(key)?.mode||'arithmetic';
                if(event.target.closest('.calculator-heading,.calculator-menu'))return;
                if(mode!=='arithmetic'){
                    if(event.key==='Enter'||event.key==='='){event.preventDefault();event.stopPropagation();pressAdvanced('=');}
                    else if(event.target.tagName!=='INPUT'){const label=calculatorKeyboardKey(event);if(label){event.preventDefault();event.stopPropagation();pressAdvanced(label);}}
                    return;
                }
                if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='a'&&event.target!==input){
                    event.preventDefault();event.stopPropagation();input.focus({preventScroll:true});input.select();return;
                }
                const label=calculatorKeyboardKey(event);if(!label)return;
                if(event.target===input&&!output.textContent&&(/^[0-9,+*/.\-]$/.test(event.key)||event.key==='Backspace'))return;
                event.preventDefault();event.stopPropagation();void press(label);
            });
            widget.addEventListener('pointerdown',event=>{
                if(!event.target.closest('input,button'))widget.focus({preventScroll:true});
            });
            widget.renderKeys=mode=>{keys.replaceChildren();calculatorKeys(mode).forEach(label=>{
                const appearance=calculatorKeyAppearance(label),button=document.createElement('button');button.type='button';button.dataset.calculatorKey=label;
                button.setAttribute('aria-label',appearance.label);button.dataset.tooltip=appearance.label;
                if(appearance.icon){
                    const icon=document.createElement('img');icon.src=`static/icons/board/${appearance.icon}.svg`;icon.alt='';button.append(icon);
                }else button.textContent=appearance.text;
                button.className=label==='='?'equals':/^[0-9,]$/.test(label)?'number-key':'operation-key';
                if(label==='next')button.classList.add('next-parameter');
                button.addEventListener('click',()=>{widget.focus({preventScroll:true});void press(label);});keys.appendChild(button);
            });};
            let drag=null;
            header.addEventListener('pointerdown',event=>{
                if(event.target.closest('button')||event.button>0)return;
                const value=calculatorValue(key);drag={x:event.clientX,y:event.clientY,before:{...value}};
                header.setPointerCapture(event.pointerId);event.preventDefault();
            });
            header.addEventListener('pointermove',event=>{
                if(!drag)return;const scale=stage.scaleX();
                const moved={...drag.before,x:round(drag.before.x+(event.clientX-drag.x)/scale),y:round(drag.before.y+(event.clientY-drag.y)/scale)};
                const angle=(moved.rotation||0)*Math.PI/180,c=Math.cos(angle)*scale,s=Math.sin(angle)*scale;
                widget.style.transform=`matrix(${c},${s},${-s},${c},${stage.x()+moved.x*scale},${stage.y()+moved.y*scale})`;
            });
            const endDrag=event=>{
                if(!drag)return;const value={...calculatorValue(key),x:round(drag.before.x+(event.clientX-drag.x)/stage.scaleX()),y:round(drag.before.y+(event.clientY-drag.y)/stage.scaleY())};
                drag=null;queueCalculator(key,value,['x','y']);
            };
            header.addEventListener('pointerup',endDrag);header.addEventListener('pointercancel',()=>{drag=null;positionCalculator(key);});
            widget.append(header,menu,input,output,advanced,keys);$("boardCalculators").appendChild(widget);calculators.set(key,widget);
        }
        if(!calculatorDrafts.has(key)){
            const input=widget.querySelector('input');if(input.value!==value.expression)input.value=value.expression;
            widget.querySelector('output').textContent=value.result;
        }
        calculatorModeView(key,widget,calculatorValue(key)||value);
        positionCalculator(key);
    }

    function diagramNode(value,common){
        const group=new Konva.Group();
        if(value.shape==='axes')common={...common,dash:[]};
        if(value.width<8 || value.height<8) return group;
        if(value.shape==='axes')group.add(new Konva.Rect({width:value.width,height:value.height,fill:'transparent'}));
        Geometry.primitives(value.shape,value.width,value.height,value).forEach(item=>{
            const attrs={...common,...(item.dimension?{strokeWidth:1.5}:{}),dash:item.dash ? [5,4] : item.dimension?[]:common.dash};
            if(item.kind==='line') group.add(new Konva.Line({...attrs,points:item.points,closed:!!item.closed,
                ...(item.arc?{name:'angle-arc',strokeScaleEnabled:false}:{})}));
            if(item.kind==='arrow') group.add(new Konva.Arrow({...attrs,points:item.points,fill:value.color,
                pointerAtBeginning:!!item.both,pointerWidth:8,pointerLength:9}));
            if(item.kind==='ellipse') group.add(new Konva.Ellipse({...attrs,x:item.x,y:item.y,radiusX:item.rx,radiusY:item.ry,...(item.filled?{fill:value.color,strokeEnabled:false,name:'right-angle-dot'}:{})}));
            if(item.kind==='text') group.add(new Konva.Text({x:item.x,y:item.y,text:item.text,fontSize:item.fontSize,...(item.annotation?{name:'geometry-label'}:{}),
                ...(item.width?{width:item.width,align:item.align}:{}),
                fontFamily:/^[xyrhα]|π|2r/.test(item.text)?'Georgia':'Arial',fontStyle:/^[xyrhα]/.test(item.text)?'italic':'normal',fill:value.color}));
        });
        if(value.shape==='axes'&&value.expression){
            const rendering=window.DSWhiteboardFunctions.ensure().then(async()=>{
                if(!group.getParent())return;
                const definitions=functionDefinitions(group.getParent().id(),value);
                const colors=['#702fa0','#2563eb','#dc2626','#16865c','#e77817','#0891b2'];let labelTop=6;
                for(const [index,fn] of M.graphFunctions(value).entries()){
                    const curve=new Konva.Group({clipX:0,clipY:0,clipWidth:value.width,clipHeight:value.height,name:'function-curve',functionName:fn.functionName});
                    const curveColor=value.curveColor||colors[index%colors.length],plotted={...value,...fn};
                    window.DSWhiteboardFunctions.asymptotes(plotted,definitions).forEach(x=>curve.add(new Konva.Line({points:[x,0,x,value.height],stroke:value.curveColor||'#7b8491',strokeWidth:1,dash:[5,5],listening:false,name:'vertical-asymptote'})));
                    window.DSWhiteboardFunctions.curve(plotted,definitions).forEach(points=>curve.add(new Konva.Line({points,stroke:curveColor,strokeWidth:value.stroke||2,lineCap:'round',lineJoin:'round',hitStrokeWidth:12})));
                    const formula=window.DSWhiteboardFunctions.compile(M.graphDisplayExpression(fn.expression),definitions,fn.functionName);
                    const tex=`${fn.functionName}(x)=${formula.tex}`;
                    const labelColor=Theme.color(curveColor,darkTheme&&!exporting);
                    const image=await formulaFor({tex,fontSize:18,color:labelColor});
                    if(!group.getParent())return;
                    const fit=Math.min(1,(value.width-20)/image.width);
                    curve.add(new Konva.Image({image,x:Math.max(10,value.width-image.width*fit-10),y:labelTop,width:image.width*fit,height:image.height*fit,listening:false,name:'graph-formula',themeTex:tex,themeColor:curveColor}));
                    labelTop+=image.height*fit+6;
                    group.add(themedNode(curve));curve.moveToBottom();group.getLayer()?.batchDraw();
                    if(labelColor!==Theme.color(curveColor,darkTheme&&!exporting))void refreshDrawingTheme().catch(()=>{});
                }
            }).catch(()=>toast('Nie udało się wyświetlić wykresu funkcji.'));
            graphRenders.add(rendering);rendering.finally(()=>graphRenders.delete(rendering));
        }
        return group;
    }

    function cleanupCalculator(key){
        const widget=calculators.get(key);
        widget?.querySelectorAll('[data-url]').forEach(output=>URL.revokeObjectURL(output.dataset.url));
        widget?.remove();calculators.delete(key);
    }

    function shapeNode(value){
        const common = {stroke:value.color,strokeWidth:value.stroke,lineCap:"round",lineJoin:"round",hitStrokeWidth:12,
            dash:value.lineStyle==='dashed'?[value.stroke*4,value.stroke*3]:value.lineStyle==='dotted'?[value.stroke,value.stroke*3]:[]};
        if(value.type==='pen' && value.smooth) return themedNode(new Konva.Path({data:Ink.inkPath(value),fill:value.color,strokeEnabled:false}));
        if(value.type==='erase')return new Konva.Line({...common,points:value.points,globalCompositeOperation:'destination-out',listening:false});
        if(value.type === "pen" || value.type === "line") return themedNode(new Konva.Line({...common,points:value.points}));
        if(value.type === "arrow"){
            const arrow=new Konva.Arrow({...common,fill:value.color,points:value.points,pointerLength:10,pointerWidth:9});
            if(!value.vectorName)return themedNode(arrow);
            const group=new Konva.Group();group.add(arrow);const label=M.vectorLabel(value),labelColor=Theme.color(value.color,darkTheme&&!exporting);
            const rendering=formulaFor({tex:label.tex,fontSize:18,color:labelColor}).then(image=>{
                if(!group.getParent())return;
                const fit=Math.min(1,label.width/image.width,label.height/image.height);
                group.add(new Konva.Image({image,x:label.x+(label.width-image.width*fit)/2,y:label.y+(label.height-image.height*fit)/2,width:image.width*fit,height:image.height*fit,
                    name:'graph-formula vector-label',themeTex:label.tex,themeColor:value.color}));
                const owner=group.getParent();if(nodes.get(owner.id())===owner){
                    owner.setAttr('worldBounds',owner.getClientRect({relativeTo:stage}));boardBottomDirty=true;
                    if(selectionIds.has(owner.id()))updateSelection();
                }
                group.getLayer()?.batchDraw();
                if(labelColor!==Theme.color(value.color,darkTheme&&!exporting))void refreshDrawingTheme().catch(()=>{});
            }).catch(()=>toast('Nie udało się wyświetlić oznaczenia wektora.'));
            graphRenders.add(rendering);rendering.finally(()=>graphRenders.delete(rendering));
            return themedNode(group);
        }
        if(value.type === "rect") return themedNode(value.diagonal||value.diagonal2||value.showHeight?diagramNode({...value,shape:'rect'},common):new Konva.Rect({...common,width:value.width,height:value.height}));
        if(value.type === "ellipse") return themedNode(value.showRadius?diagramNode({...value,shape:'circle'},common):new Konva.Ellipse({...common,x:value.width/2,y:value.height/2,radiusX:value.width/2,radiusY:value.height/2}));
        if(value.type === "text") return themedNode(new Konva.Text({text:value.text,fontSize:value.fontSize,fontFamily:"Arial",fill:value.color,lineHeight:1.25}));
        if(value.type==='diagram') return themedNode(diagramNode(value,common));
        if(value.type==='calculator') return calculatorNode(value);
        return new Konva.Rect({width:value.width,height:value.height,fill:'transparent',stroke:"#c5cfdb",dash:[5,5]});
    }

    function scheduleInkFlush(){
        clearTimeout(inkFlushTimer);
        inkFlushTimer=setTimeout(flushInk,300);
    }

    function flushInk(force=false){
        clearTimeout(inkFlushTimer);
        if(!deferredInk.size)return;
        if(!force&&(gesture||exporting)){scheduleInkFlush();return;}
        for(const key of deferredInk){const node=nodes.get(key);if(node?.getLayer()===inkLayer)node.moveTo(layer);}
        deferredInk.clear();sortNodes(layer);inkLayer.batchDraw();layer.batchDraw();
    }

    function renderObject(objectId,force=false){
        if(gesture?.id === objectId||gesture?.items?.some(item=>item.id===objectId)) return;
        boardBottomDirty=true;
        const existing=nodes.get(objectId),previous=existing&&renderedValues.get(existing);
        const value = optimistic.has(objectId) ? optimistic.get(objectId) : records.get(objectId)?.object;
        if(!force&&existing&&existing.scaleX()===1&&existing.scaleY()===1&&M.sameDrawing(previous,value)){
            if(existing.x()!==value.x||existing.y()!==value.y)existing.position({x:value.x,y:value.y});
            if(existing.rotation()!==(value.rotation||0))existing.rotation(value.rotation||0);
            if(value.x!==previous.x||value.y!==previous.y){
                const bounds=existing.getAttr('worldBounds');
                existing.setAttr('worldBounds',{...bounds,x:bounds.x+value.x-previous.x,y:bounds.y+value.y-previous.y});
            }
            renderedValues.set(existing,value);
            if(!exporting){const scale=stage.scaleX();existing.visible(!editingSource(objectId)&&intersects(existing.getAttr('worldBounds'),{x:-stage.x()/scale,y:-stage.y()/scale,width:stage.width()/scale,height:stage.height()/scale}));}
            if(isMedia(value)){updatePhoto(objectId);loadPhoto(objectId,existing);}
            if(value.type==='calculator')positionCalculator(objectId);
            if(value.type==='erase'&&(value.x!==previous.x||value.y!==previous.y))refreshMasks();
            if(!batchRendering)sortNodes(existing.getLayer());
            if(!batchRendering&&selectionIds.has(objectId))updateSelection();
            return;
        }
        const previousKind=existing?.getAttr('boardType');
        if(['image','header'].includes(previousKind))refreshPaperSurfaces();
        if(selected === objectId) transformer.nodes([]);
        nodes.get(objectId)?.destroy();
        nodes.delete(objectId);
        deferredInk.delete(objectId);
        if(value?.type==='erase')flushInk(true);
        if(value?.type==='erase'||previousKind==='erase')refreshMasks();
        if(!isMedia(value)){
            photos.get(objectId)?.remove();
            photos.delete(objectId);
        }
        if(value?.type!=='calculator'){
            cleanupCalculator(objectId);
        }
        if(!value){
            if(selectionIds.has(objectId)){selectionIds.delete(objectId);updateSelection();}
            layer.batchDraw();
            return;
        }
        const group = new Konva.Group({id:objectId,x:value.x,y:value.y,
            rotation:value.rotation||0,boardType:value.type,draggable:false});
        renderedValues.set(group,value);
        const content = shapeNode(value);
        group.add(content);
        const deferred=value.type==='pen'&&!exporting&&(!batchRendering||gesture?.type==='draw')&&tool==='pen';
        const parentLayer = deferred?inkLayer:isMedia(value) ? imageLayer : layer;
        if(deferred){deferredInk.add(objectId);scheduleInkFlush();}
        parentLayer.add(group);
        group.setAttr('worldBounds',group.getClientRect({relativeTo:stage}));
        if(!exporting){
            const scale=stage.scaleX();
            group.visible(intersects(group.getAttr('worldBounds'),{x:-stage.x()/scale,y:-stage.y()/scale,width:stage.width()/scale,height:stage.height()/scale}));
        }
        nodes.set(objectId,group);
        if(editingSource(objectId))group.hide();
        if(value.type==='calculator') updateCalculator(objectId,value);
        if(!batchRendering)sortNodes(parentLayer);
        transformer.moveToTop();
        if(!batchRendering&&selectionIds.has(objectId))updateSelection();
        if(isMedia(value)){updatePhoto(objectId);loadPhoto(objectId,group);}
        group.on("dragstart transformstart", () => {
            if(gesture?.type==='rotate')return;
            const record = records.get(objectId);
            gesture = {type:"edit",id:objectId,before:clone(record.object),version:record.version};
            select(objectId);
        });
        group.on("dragmove transform",()=>{
            if(gesture?.type==='rotate')return;
            group.y(Math.max(boardTop,group.y()));updatePhoto(objectId);
            if(value.width){
                if(value.width*group.scaleX()>M.boardWidth)group.scaleX(M.boardWidth/value.width);
                const bounds=M.bounds({...value,x:0,y:0,width:value.width*group.scaleX(),height:value.height*group.scaleY()});
                group.x(Math.max(-bounds.x,Math.min(M.boardWidth-bounds.x-bounds.width,group.x())));updatePhoto(objectId);
            }
            if(value.type==='diagram'&&['angle','right-triangle'].includes(value.shape)){
                const markers=Geometry.primitives(value.shape,value.width,value.height,{...value,scaleX:group.scaleX(),scaleY:group.scaleY()});
                const arcs=markers.filter(item=>item.arc),dots=markers.filter(item=>item.filled);
                group.find('.angle-arc').forEach((node,i)=>{if(arcs[i])node.points(arcs[i].points);});
                group.find('.right-angle-dot').forEach((node,i)=>{node.visible(Boolean(dots[i]));if(dots[i])node.setAttrs({x:dots[i].x,y:dots[i].y,radiusX:dots[i].rx,radiusY:dots[i].ry});});
            }
        });
        group.on("dragend transformend", () => {
            if(gesture?.type==='rotate')return;
            if(gesture?.id !== objectId) return;
            const edit = gesture;
            gesture = null;
            const next = {...edit.before,x:round(group.x()),y:round(group.y())};
            if(sizedTypes.has(next.type)){
                next.width = round(next.width * group.scaleX());
                next.height = round(next.height * group.scaleY());
            }
            if(next.type==='diagram' && ['axes','number-line'].includes(next.shape) && next.xStep){
                next.width=Math.max(112,Math.round(next.width/56)*56);next.height=Math.max(112,Math.round(next.height/56)*56);
                Object.assign(next,M.snapDiagram(next,boardTop));
            }
            commit(objectId,next,edit.before,edit.version);
        });
        group.on("dblclick dbltap pointerdblclick", () => {
            editBoardObject(objectId);
        });
        parentLayer.batchDraw();
    }

    function editBoardObject(key){
        if(!isTeacher||tool!=='select'||optimistic.has(key))return;
        if(editingText?.id===key&&!$("textEditor").hidden||editingFormula?.id===key&&!$("mathEditor").hidden||graphEditing?.id===key&&!$("graphEditor").hidden)return;
        const record=records.get(key);if(!record?.object)return;
        if(record.object.type==='diagram'&&record.object.shape==='axes'){editGraphObject(key);return;}
        if(record.object.type==='arrow'&&record.object.vectorName){editVectorObject(key);return;}
        const editing={id:key,before:clone(record.object),version:record.version};
        if(record.object.type==='text'||record.object.type==='formula'&&record.object.textMode)openText(null,editing);
        else if(record.object.type==='formula')openFormula(null,editing);
    }

    function apply(change){
        const previousFunction=functionKey(records.get(change.id)?.object);
        if(M.applyChange(records,change)){
            const preview=peerDrafts.get(change.id);
            if(!exporting&&preview?.motion&&change.object?.type==='pen'&&!optimistic.has(change.id)&&!nodes.has(change.id)){
                // Finish the last received segment before replacing it with the saved path.
                preview.object=change.object;preview.complete=true;preview.settling=true;
                preview.motion.update(change.object,performance.now(),80);preview.animating=true;
                if(!peerInkFrame)peerInkFrame=requestAnimationFrame(animatePeerInk);
            }else renderObject(change.id);
            if(previousFunction!==functionKey(change.object))refreshFunctions();
            return true;
        }
        return false;
    }

    function sortNodes(parentLayer){
        const overlays=[selectionBox,transformer,vertexHandles].filter(node=>node?.getLayer()===parentLayer);
        overlays.forEach((node,index)=>{if(node.zIndex()!==parentLayer.getChildren().length-overlays.length+index)node.moveToTop();});
        [...nodes.entries()].filter(([,node])=>node.getLayer()===parentLayer)
            .sort((a,b)=>(records.get(a[0])?.order??Infinity)-(records.get(b[0])?.order??Infinity))
            .forEach(([,node],index)=>{if(node.zIndex()!==index)node.zIndex(index);});
    }

    function applyChanges(changes){
        if(!changes.length)return;
        let changed=false;
        batchRendering=true;
        try {changes.forEach(change=>{changed=apply(change)||changed;});}
        finally {batchRendering=false;if(changed){sortNodes(imageLayer);sortNodes(layer);}}
        if(changed)renderLiveFrames();
    }

    async function restoreChanges(changes,roomGeneration){
        restoringGeneration=roomGeneration;status();
        try{
            const keys=[];
            changes.forEach(change=>{if(M.applyChange(records,change))keys.push(change.id);});
            boardTop=M.topBoundary([...records.values()].map(record=>record.object));topInitialized=true;
            const remembered=restoreRememberedView();
            if(!gesture&&!remembered){
                const header=[...records.values()].map(record=>record.object).find(value=>value?.type==='header'&&value.y>=boardTop&&value.y<=boardTop+112);
                if(header)positionTask(header,boardTop);else stage.y(workspaceTop()-boardTop*stage.scaleY());
            }
            updateView();
            const scale=stage.scaleX(),viewport={x:-stage.x()/scale,y:-stage.y()/scale,width:stage.width()/scale,height:stage.height()/scale};
            const pending=keys.map(key=>({key,priority:records.get(key).object&&intersects(M.bounds(records.get(key).object),viewport)?0:1})).sort((a,b)=>a.priority-b.priority);
            let index=0;
            while(index<pending.length){
                if(roomGeneration!==generation||stopped)return;
                const start=performance.now(),budget=gesture?2:5;
                batchRendering=true;
                try{
                    do{renderObject(pending[index++].key);}while(index<pending.length&&performance.now()-start<budget);
                }finally{batchRendering=false;sortNodes(imageLayer);sortNodes(layer);}
                if(index<pending.length)await new Promise(resolve=>setTimeout(resolve,0));
            }
            renderLiveFrames();
        }finally{if(restoringGeneration===roomGeneration)restoringGeneration=-1;}
    }

    function commit(objectId, after, before = null, expected = 0, mode = "normal", history = null, calculatorFields = null){
        if(!boardId || stopped || optimistic.has(objectId)) return;
        if(JSON.stringify(after)===JSON.stringify(before))return;
        optimistic.set(objectId,clone(after));
        renderObject(objectId);
        if(functionKey(after)!==functionKey(before))refreshFunctions();
        const action={id:objectId,op_id:id(),object:clone(after),before:clone(before),expected_version:expected,mode,history,
            ...(calculatorFields?{calculatorFields}: {})};
        queue.push(action);backupAction(action);
        status();
        drain();
    }

    function actionTouches(action,key){return action.batch?action.items.some(item=>item.id===key):action.id===key;}

    function settlePending(action,changes){
        const updated=new Set();
        for(const change of changes){
            for(const item of gesture?.items||[]){if(item.id===change.id&&item.dependsOn===action.op_id){item.version=change.version;delete item.dependsOn;}}
            for(const next of queue)if(next.batch)for(const item of next.items){
                if(item.id===change.id&&item.dependsOn===action.op_id){item.version=change.version;delete item.dependsOn;updated.add(next);}
            }
            if(!queue.some(next=>actionTouches(next,change.id)))optimistic.delete(change.id);
        }
        return [...updated];
    }

    function cancelPending(action){
        const cancelled=new Set([action.op_id]),keys=new Set(action.batch?action.items.map(item=>item.id):[action.id]);
        for(let i=0;i<queue.length;){
            const next=queue[i];
            if(next.batch&&next.items.some(item=>cancelled.has(item.dependsOn))){cancelled.add(next.op_id);next.items.forEach(item=>keys.add(item.id));queue.splice(i,1);}
            else i++;
        }
        keys.forEach(key=>{if(!queue.some(next=>actionTouches(next,key)))optimistic.delete(key);});
        if(gesture?.items?.some(item=>cancelled.has(item.dependsOn)))finishDrawing(false);
        return keys;
    }

    function updateHistoryVersions(changes){
        for(const change of changes)for(const stack of [undo,redo]){
            const entry=[...stack].reverse().find(item=>item.batch?item.items.some(row=>row.id===change.id):item.id===change.id);
            if(!entry)continue;
            const item=entry.batch?entry.items.find(row=>row.id===change.id):entry,state=stack===undo?item.after:item.before,value=change.object;
            if(state===value||state&&value&&state.x===value.x&&state.y===value.y&&M.sameDrawing(state,value))item.version=change.version;
        }
    }

    async function drain(){
        if(sending||stopped||!queue.length||writeFailures&&retryTimer)return;
        clearTimeout(retryTimer);
        retryTimer=null;
        sending = true;
        status();
        const action = queue[0];
        let retry = false;
        try {
            await (backupWrites.get(action)||backupAction(action));if(stopped)return;
            if(action.batch){
                const result=await request(`${endpoint()}/${action.style?'style':'move'}`,{method:'POST',body:JSON.stringify({op_id:action.op_id,
                    ...(action.style?{}:{dx:action.dx,dy:action.dy,...(action.transform?{transform:true}:{})}),
                    items:action.items.map(item=>({id:item.id,expected_version:item.version,...(action.style
                        ?action.styleProperty==='stroke'?{stroke:item.after.stroke}:{color:item.after.color,...(item.after.type==='diagram'&&item.after.shape==='axes'?{curveColor:item.after.curveColor??null}:{})}
                        :action.transform?{x:item.after.x,y:item.after.y,rotation:item.after.rotation||0}:{})}))})});
                queue.shift();const updated=settlePending(action,result.changes);applyChanges(result.changes);
                const versions=new Map(result.changes.map(change=>[change.id,change.version]));
                const entry={batch:true,transform:!!action.transform,style:!!action.style,styleProperty:action.styleProperty,dx:action.dx,dy:action.dy,items:action.items.map(item=>({...item,version:versions.get(item.id)}))};
                if(action.mode==='normal'){undo.push(entry);if(undo.length>150)undo.shift();redo.length=0;}
                else if(action.mode==='undo')redo.push({...action.history,items:action.history.items.map(item=>({...item,version:versions.get(item.id)}))});
                else undo.push({...action.history,items:action.history.items.map(item=>({...item,version:versions.get(item.id)}))});
                updateHistoryVersions(result.changes);updateSelection();writeFailures=0;online=pollFailures<2;await confirmBackup(action,updated);return;
            }
            const result = await request(`${endpoint()}/objects`, {method:"POST",body:JSON.stringify({
                id:action.id,op_id:action.op_id,object:action.object,expected_version:action.expected_version
            })});
            queue.shift();
            const updated=settlePending(action,[result.change]);
            if(!apply(result.change))renderObject(action.id);
            if(graphEditing?.id===action.id&&!graphEditing.version&&action.expected_version===0){
                graphEditing.version=result.change.version;graphEditing.before=clone(result.change.object);
            }
            const entry = {id:action.id,before:action.before,after:action.object,version:result.change.version};
            if(action.mode === "normal"){
                undo.push(entry);
                if(undo.length > 150) undo.shift();
                redo.length = 0;
            } else if(action.mode === "undo") redo.push({...action.history,version:result.change.version});
            else undo.push({...action.history,version:result.change.version});
            updateHistoryVersions([result.change]);
            if(placementSelection&&nodes.has(placementSelection)&&!selected)select(placementSelection);
            writeFailures=0;online=pollFailures<2;
            await confirmBackup(action,updated);
        } catch(error){
            if(stopped) return;
            if(error.status===409&&action.calculatorFields&&error.payload?.current&&(action.rebases||0)<4){
                const current=error.payload.current,next=window.DSWhiteboardCalculatorState.merge(current.object,action.object,action.calculatorFields);
                if(next){
                    apply(current);action.before=clone(current.object);action.object=next;action.expected_version=current.version;
                    action.rebases=(action.rebases||0)+1;optimistic.set(action.id,clone(next));renderObject(action.id);
                    await backupAction(action);return;
                }
            }
            if(error.status && error.status < 500 && error.status !== 429){
                writeFailures=0;online=pollFailures<2;
                queue.shift();
                const pending=queue.slice();
                const affected=cancelPending(action);
                const rejected=[action,...pending.filter(next=>!queue.includes(next))];
                try{const session=await backupReady;await session?.reject(rejected);await backupPrompt('Części zmian nie zapisano. Kopia jest zachowana.');}catch(backupFailure){backupError(backupFailure);}
                if(action.batch){
                    affected.forEach(key=>renderObject(key));
                    cursor=0;poll();toast(error.message);return;
                }
                if(error.payload?.current) apply(error.payload.current);
                affected.forEach(key=>renderObject(key));
                live?.update({draft:null,cancelled:action.id});
                toast(error.message);
            } else {
                writeFailures++;
                online = false;
                retry = true;
            }
        } finally {
            sending = false;
            status();
            if(queue.length && !stopped){
                retryTimer=setTimeout(()=>{retryTimer=null;void drain();},retry?Math.min(5000,750*2**Math.min(writeFailures-1,3)):0);
            }
        }
    }

    function historyAction(isRedo){
        const mode=isRedo?'redo':'undo';
        if(stopped||gesture||exporting||switchingStudent||dirty()&&(!queue.length||!queue.every(action=>action.mode===mode)))return;
        const source = isRedo ? redo : undo, entry = source.at(-1);
        if(!entry) return;
        if((entry.batch?entry.items:[entry]).some(item=>optimistic.has(item.id)))return;
        source.pop();
        if(entry.batch){
            if(entry.items.some(item=>records.get(item.id)?.version!==item.version)){
                toast('Obiekty zmieniła inna osoba. Zaznacz je ponownie.');status();return;
            }
            if(entry.style){commitBatch({batch:true,style:true,styleProperty:entry.styleProperty,op_id:id(),mode:isRedo?'redo':'undo',history:entry,
                items:entry.items.map(item=>({id:item.id,before:clone(records.get(item.id).object),after:clone(isRedo?item.after:item.before),version:item.version}))});return;}
            if(entry.transform){commitTransform(entry.items.map(item=>({id:item.id,before:clone(records.get(item.id).object),after:clone(isRedo?item.after:item.before),version:item.version})),isRedo?'redo':'undo',entry);return;}
            commitMove(entry.items.map(item=>({id:item.id,before:clone(records.get(item.id).object),version:item.version})),
                entry.dx*(isRedo?1:-1),entry.dy*(isRedo?1:-1),isRedo?'redo':'undo',entry);return;
        }
        const current = records.get(entry.id);
        if(current?.version !== entry.version){
            toast("Obiekt zmieniła inna osoba. Jej zmiana nie została cofnięta.");
            status();
            return;
        }
        commit(entry.id,isRedo ? entry.after : entry.before,current.object,current.version,isRedo ? "redo" : "undo",entry);
    }

    function deleteSelected(){
        if(!selected || dirty()) return;
        const keys=[...selectionIds];deselect();
        keys.forEach(key=>{const current=records.get(key);if(current?.object)commit(key,null,current.object,current.version);});
        deselect();
    }

    function targetId(target){
        let node = target;
        while(node && node !== stage){
            if(nodes.has(node.id())) return node.id();
            node = node.getParent();
        }
        return null;
    }

    function graphAt(screen,includeVectors=false){
        let found=null,order=-1;
        for(const [key,node] of nodes){
            const kind=node.getAttr('boardType');if(!node.isVisible()||kind!=='diagram'&&(!includeVectors||kind!=='arrow'))continue;
            const value=optimistic.get(key)||records.get(key)?.object;
            const vector=includeVectors&&kind==='arrow'&&value?.vectorName;if(!vector&&value?.shape!=='axes')continue;
            const point=node.getAbsoluteTransform().copy().invert().point(screen),next=records.get(key)?.order??Number.MAX_SAFE_INTEGER;
            let hit=point.x>=0&&point.y>=0&&point.x<=value.width&&point.y<=value.height;
            if(vector){
                const [x,y,bx,by]=value.points,dx=bx-x,dy=by-y,t=Math.max(0,Math.min(1,((point.x-x)*dx+(point.y-y)*dy)/(dx*dx+dy*dy||1))),label=M.vectorLabel(value);
                hit=Math.hypot(point.x-x-t*dx,point.y-y-t*dy)<=Math.max(6/stage.scaleX(),value.stroke/2)
                    ||point.x>=label.x&&point.x<=label.x+label.width&&point.y>=label.y&&point.y<=label.y+label.height;
            }
            if(hit&&next>=order){found=key;order=next;}
        }
        return found;
    }

    function settleGraphClick(key,cancel=false){
        const pending=graphClickDrafts.get(key);if(!pending)return;
        graphClickDrafts.delete(key);clearTimeout(pending.timer);pending.preview?.destroy();inkLayer.batchDraw();
        if(cancel||pending.generation!==generation||stopped)live?.update({draft:null,cancelled:key});
        else {publishDraft(pending.drawing,pending.value,true);commit(key,pending.value);}
        status();
    }

    function deferGraphClick(drawing,value,preview){
        const key=drawing.draftId,pending={drawing,value,preview,generation,timer:null};
        graphClickDrafts.set(key,pending);pending.timer=setTimeout(()=>settleGraphClick(key),500);
    }

    function isGraphTap(drawing){
        return Boolean(drawing.graphClick)&&Math.max(...drawing.samples.map(point=>Math.hypot(point[0],point[1])))*stage.scaleX()<=3;
    }

    function flushGraphClicks(){for(const key of graphClickDrafts.keys())settleGraphClick(key);}

    function editGraphObject(key){
        if(!isTeacher||!boardId||stopped||exporting||switchingStudent||!['pen','hand','select'].includes(tool))return false;
        const record=records.get(key);if(record?.object?.type==='arrow'&&record.object.vectorName)return editVectorObject(key);
        if(record?.object?.type!=='diagram'||record.object.shape!=='axes')return false;
        if(graphEditing?.id===key&&!$("graphEditor").hidden){$($("graphMode").value==='custom'?'graphExpression':'graphA').focus();return true;}
        if(!prepareInline())return false;
        if(optimistic.has(key)){toast('Poczekaj na zapisanie wykresu.');return false;}
        for(const [id,pending] of graphClickDrafts)if(pending.drawing.graphClick===key)settleGraphClick(id,true);
        finishDrawing(false);setTool('select');select(key);
        openGraph({id:key,before:clone(record.object),version:record.version});return true;
    }

    function editVectorObject(key){
        if(!isTeacher||!boardId||stopped||exporting||switchingStudent||!['pen','hand','select'].includes(tool))return false;
        const record=records.get(key);if(record?.object?.type!=='arrow'||!record.object.vectorName||!prepareInline())return false;
        if(optimistic.has(key)){toast('Poczekaj na zapisanie wektora.');return false;}
        for(const [id,pending] of graphClickDrafts)if(pending.drawing.graphClick===key)settleGraphClick(id,true);
        finishDrawing(false);setTool('select');select(key);$("vectorName").focus();$("vectorName").select();return true;
    }

    function startDrawing(event){
        const freehand=tool==='select'&&event.evt.button===2;
        if(!boardId || stopped || exporting || switchingStudent || event.evt.button > 0&&!freehand) return;
        historyRepeat?.stop();
        if(viewFrame)updateView();
        if(placingMaterial){
            const point=worldPoint();materialPoint={x:Math.min(M.boardWidth-840,M.snap(point.x)),y:Math.max(0,M.snap(point.y))};
            placingMaterial=false;setTool(materialPreviousTool);$("insertionMarker").hidden=false;
            materialPanel?.pointChanged();materialPanel?.setOpen(true);updateView();return;
        }
        if(!$("mathEditor").hidden||!$("textEditor").hidden)return;
        if(gesture?.type==='draw' && gesture.pointerType==='pen' && event.evt.pointerType==='touch') return;
        stage.container().focus({preventScroll:true});
        stopFollowing();
        if(event.evt.pointerType === "touch"){
            pointers.set(event.evt.pointerId,{x:event.evt.clientX,y:event.evt.clientY});
            if(pointers.size > 1){
                finishDrawing(false);
                const points = [...pointers.values()], rect = stage.container().getBoundingClientRect();
                const center = {x:(points[0].x+points[1].x)/2-rect.left,y:(points[0].y+points[1].y)/2-rect.top};
                pinch = {distance:Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y),scale:stage.scaleX(),world:worldPoint(center)};
                ignoreTouch = true;
                return;
            }
            if(ignoreTouch||tool==='pen'&&pointerInput.penRecent()) return;
        }
        const point = worldPoint(), screen = stage.getPointerPosition();
        if(freehand){
            if(!prepareInline()||gesture||uploads)return;
            event.evt.preventDefault();deselect();
            gesture={type:'lasso',points:[point],pointerId:event.evt.pointerId};
            lasso.points([point.x,point.y]);lasso.show();inkLayer.batchDraw();return;
        }
        const rawX=(screen.x-stage.x())/stage.scaleX();
        const rawY=(screen.y-stage.y())/stage.scaleY();
        if((rawX<0||rawX>M.boardWidth||rawY<boardTop||rawY>100000)&&!['hand','select'].includes(tool)&&!spaceHeld)return;
        if(tool==='diagram:axes'||tool==='diagram:number-line'){point.x=M.snap(point.x);point.y=M.snap(point.y);}
        if(event.target.getParent() === transformer || event.target === transformer || event.target.hasName('vertex-handle')) return;
        if(tool === "hand" || spaceHeld){
            gesture = {type:"pan",screen:{...screen},position:stage.position()};
            return;
        }
        const objectId = targetId(event.target);
        if(tool === "select"){
            if(!prepareInline())return;
            if(placementSelection){
                if(!$("graphEditor").hidden)closeInlineEditors();
                if(!objectId&&event.target!==selectionBox)return;
            }
            if(tool==='select'){
                if(objectId){select(objectId);beginSelectionMove(point);}
                else if(event.target===selectionBox)beginSelectionMove(point);
                else {
                    deselect();gesture={type:'marquee',start:point};marquee.setAttrs({...M.selectionRect(point,point),visible:true});inkLayer.batchDraw();
                }
                return;
            }
        }
        if(tool === "eraser"){
            gesture = {type:"erase"};
            eraseAt(objectId);
            return;
        }
        if(tool === "text"){
            openText(point);
            return;
        }
        if(tool==='laser'){gesture={type:'laser',pointerId:event.evt.pointerId};laser.start(point);positionLocalPointer();return;}
        gesture = {type:"draw",draftId:id(),start:point,points:[0,0,0,0],samples:[[0,0,event.evt.pressure||.5]],
            rect:stage.container().getBoundingClientRect(),pointerId:event.evt.pointerId,pointerType:event.evt.pointerType,
            pressure:event.evt.pointerType==='pen',tool,color,stroke:tool==='erase'?Math.max(8,stroke*4):stroke,lineStyle,
            graphClick:isTeacher&&tool==='pen'&&event.evt.pointerType==='mouse'?graphAt(screen,true):null};
        const rect=gesture.rect,sx=rect.width/stage.width(),sy=rect.height/stage.height();
        gesture.inputBounds={left:Math.max(rect.left,rect.left+stage.x()*sx),right:Math.min(rect.right,rect.left+(stage.x()+M.boardWidth*stage.scaleX())*sx),
            top:Math.max(rect.top,rect.top+(stage.y()+boardTop*stage.scaleY())*sy),bottom:Math.min(rect.bottom,rect.top+(stage.y()+100000*stage.scaleY())*sy)};
        gesture.lastClient={x:event.evt.clientX,y:event.evt.clientY};
        try{event.evt.target?.setPointerCapture(event.evt.pointerId);gesture.captureTarget=event.evt.target;}catch(_error){}
        draft = new Konva.Group({x:point.x,y:point.y,listening:false});
        draft.add(shapeNode(tool==='pen'?Ink.inkObject(gesture.samples,point,color,stroke,gesture.pressure):tool==='erase'?{type:'erase',points:[0,0,0,0],color,stroke:gesture.stroke}:M.shape(tool,point,point,color,stroke)));
        // Pixel erasing must share the saved-ink canvas; other drafts redraw independently.
        (tool==='erase'?layer:inkLayer).add(draft);
        updateDraft(point,event.evt);
        status();
    }

    function eraseAt(objectId){
        if(!objectId || optimistic.has(objectId)) return;
        const current = records.get(objectId);
        if(current?.object) commit(objectId,null,current.object,current.version);
    }

    function appendInk(event,point){
        const drawing=gesture;
        if(!drawing || !['pen','erase'].includes(drawing.tool)) return;
        const rect=drawing.rect;
        const coalesced=event?.getCoalescedEvents?.() || [];
        const events=coalesced.length ? coalesced : event ? [event] : [];
        const candidates=events.length?events.map(sample=>({x:((sample.clientX-rect.left)*stage.width()/rect.width-stage.x())/stage.scaleX(),
            y:((sample.clientY-rect.top)*stage.height()/rect.height-stage.y())/stage.scaleY(),pressure:sample.pressure})): [point];
        candidates.forEach(sample=>{
            const x=M.clampX(sample.x)-drawing.start.x,y=Math.max(boardTop,sample.y)-drawing.start.y,last=drawing.samples.at(-1);
            if(!Number.isFinite(x)||!Number.isFinite(y)||Math.hypot(x-last[0],y-last[1])<.25/stage.scaleX()) return;
            const pressure=Number.isFinite(sample.pressure)&&sample.pressure>0?sample.pressure:last[2];
            drawing.samples.push([x,y,pressure]);
        });
        if(drawing.samples.length>3000) drawing.samples=Ink.sampleStroke(drawing.samples,1800);
    }

    function renderDraft(){
        draftFrame=0;
        const drawing=gesture;
        if(!drawing || drawing.type!=='draw' || !draft) return;
        paintInputFrame(()=>{
            if(drawing.tool==='pen'||drawing.tool==='erase'){
                const value={...Ink.inkObject(drawing.samples,drawing.start,drawing.color,drawing.stroke,drawing.pressure),type:drawing.tool};
                if(drawing.tool==='pen')draft.getChildren()[0].data(Ink.inkPath(value,false));
                else {draft.getChildren()[0].points(value.points);refreshMasks({...value,type:'erase'});}
                if(!isGraphTap(drawing))publishDraft(drawing,value);
            } else {
                const shape=drawing.tool==='diagram:axes'
                    ? M.graphShape(drawing.start,drawing.last||drawing.start,drawing.color,drawing.stroke,axisStep('axisXStep'),axisStep('axisYStep'))
                    : drawing.tool==='diagram:number-line' ? M.numberLineShape(drawing.start,drawing.last||drawing.start,drawing.color,drawing.stroke,axisStep('axisXStep'))
                    : drawing.tool==='diagram:sector'?M.sectorShape(drawing.start,drawing.last||drawing.start,drawing.color,drawing.stroke,boardTop)
                    : M.shape(drawing.tool,drawing.start,drawing.last||drawing.start,drawing.color,drawing.stroke);
                const value={...shape,lineStyle:drawing.lineStyle};
                drawing.value=value;
                draft.position({x:value.x,y:value.y});draft.destroyChildren();draft.add(shapeNode(value));
                publishDraft(drawing,value);
            }
        },[draft.getLayer()]);
    }

    function updateDraft(point,event){
        const drawing = gesture;
        if(!drawing || drawing.type !== "draw") return;
        drawing.rawLast=point;
        drawing.last=drawing.tool==='line'?M.lineEnd(drawing.start,point,!!event?.shiftKey):point;
        appendInk(event,point);
        if(!draftFrame) draftFrame=requestAnimationFrame(renderDraft);
    }

    function constrainLine(event){
        if(event.key!=='Shift'||gesture?.type!=='draw'||gesture.tool!=='line')return;
        gesture.last=M.lineEnd(gesture.start,gesture.rawLast||gesture.start,event.type==='keydown');
        if(!draftFrame)draftFrame=requestAnimationFrame(renderDraft);
    }

    function drawingInput(event){
        const drawing=gesture,rect=drawing.rect,samples=[...(event.getCoalescedEvents?.()||[])];
        if(!samples.length||!(samples.at(-1).timeStamp>event.timeStamp))samples.push(event);
        const accepted=[];let exited=false;
        for(const sample of samples){
            if(!Number.isFinite(sample.clientX)||!Number.isFinite(sample.clientY))continue;
            const result=window.DSWhiteboardPointer.clip(drawing.lastClient,{x:sample.clientX,y:sample.clientY},drawing.inputBounds);
            drawing.lastClient=result.point;accepted.push({clientX:result.point.x,clientY:result.point.y,pressure:sample.pressure});
            if(result.exited){exited=true;break;}
        }
        const last=accepted.at(-1)||{clientX:drawing.lastClient.x,clientY:drawing.lastClient.y};
        return {exited,point:worldPoint({x:(last.clientX-rect.left)*stage.width()/rect.width,y:(last.clientY-rect.top)*stage.height()/rect.height}),
            event:{...last,shiftKey:event.shiftKey,getCoalescedEvents:()=>accepted}};
    }

    function moveDrawing(event){
        if(pointers.has(event.evt.pointerId)) pointers.set(event.evt.pointerId,{x:event.evt.clientX,y:event.evt.clientY});
        if(pinch && pointers.size >= 2){
            const points = [...pointers.values()], rect = stage.container().getBoundingClientRect();
            const distance = Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y);
            const scale = Math.max(.15,Math.min(4,pinch.scale*distance/Math.max(1,pinch.distance)));
            stage.scale({x:scale,y:scale});
            stage.position({x:(points[0].x+points[1].x)/2-rect.left-pinch.world.x*scale,
                y:(points[0].y+points[1].y)/2-rect.top-pinch.world.y*scale});
            requestView();
            return;
        }
        if(!gesture || ignoreTouch) return;
        if(gesture.type==='draw' && event.evt.pointerId!==gesture.pointerId) return;
        if(gesture.type === "pan"){
            const pointer = stage.getPointerPosition();
            stage.position({x:gesture.position.x+pointer.x-gesture.screen.x,y:gesture.position.y+pointer.y-gesture.screen.y});
            requestView();
        } else if(gesture.type === "erase") eraseAt(targetId(stage.getIntersection(stage.getPointerPosition()) || stage));
        else if(gesture.type === "draw"){
            const input=drawingInput(event.evt);updateDraft(input.point,input.event);
            if(input.exited)finishDrawing(true);
        }
        else if(gesture.type==='marquee'){marquee.setAttrs(M.selectionRect(gesture.start,worldPoint()));inkLayer.batchDraw();}
        else if(gesture.type==='lasso'){
            const point=worldPoint(),last=gesture.points.at(-1);
            if(Math.hypot(point.x-last.x,point.y-last.y)*stage.scaleX()<2)return;
            gesture.points.push(point);
            if(gesture.points.length>1024)gesture.points=gesture.points.filter((_,i)=>!(i%2));
            lasso.points(gesture.points.flatMap(p=>[p.x,p.y]));inkLayer.batchDraw();
        }
        else if(gesture.type==='selection-move')moveSelection(worldPoint());
        else if(gesture.type==='laser'&&event.evt.pointerId===gesture.pointerId)laser.move(worldPoint());
    }

    function finishDrawing(save = true,endEvent=null){
        if(gesture?.type==='laser'){laser.finish();gesture=null;}
        if(gesture?.type==='rotate'){gesture.cancelled=!save;transformer.stopTransform();return;}
        if(gesture?.type==='vertex-edit'){gesture.cancelled=!save;gesture.handle.stopDrag();finishVertexEdit();return;}
        if(gesture?.type==='lasso'){
            const polygon=gesture.points;gesture=null;lasso.hide();inkLayer.batchDraw();
            if(save&&polygon.length>=3){
                const keys=[...nodes].filter(([key])=>{
                    const value=records.get(key)?.object;
                    return value&&!optimistic.has(key)&&M.lassoIntersects(value,polygon,value.type==='diagram'?Geometry.primitives(value.shape,value.width,value.height,value):[]);
                }).map(([key])=>key);
                M.linkedSelection(records,keys).forEach(key=>selectionIds.add(key));updateSelection();
            }
        }else if(gesture?.type==='marquee'){
            const rect=M.selectionRect(gesture.start,worldPoint());gesture=null;marquee.hide();inkLayer.batchDraw();
            if(save&&Math.max(rect.width,rect.height)>3){
                const keys=[...nodes].filter(([key,node])=>!optimistic.has(key)&&intersects(node.getAttr('worldBounds'),rect)).map(([key])=>key);
                M.linkedSelection(records,keys).forEach(key=>selectionIds.add(key));updateSelection();
            }
        }else if(gesture?.type==='selection-move'){
            if(selectionFrame){cancelAnimationFrame(selectionFrame);selectionFrame=0;}
            if(save)renderSelectionMove();
            const move=gesture;gesture=null;
            if(move.parents.size){
                move.parents.forEach((parent,key)=>nodes.get(key)?.moveTo(parent));selectionBox.moveTo(layer);
                sortNodes(imageLayer);sortNodes(layer);inkLayer.batchDraw();
            }
            if(save)commitMove(move.items,move.dx,move.dy);
            else move.items.forEach(item=>renderObject(item.id));
            updateSelection();
        }
        if(gesture?.type === "draw"){
            const drawing = gesture;
            if(endEvent && save){const input=drawingInput(endEvent);updateDraft(input.point,input.event);}
            if(draftFrame){cancelAnimationFrame(draftFrame);draftFrame=0;}
            renderDraft();
            const value = ['pen','erase'].includes(drawing.tool) ? {...Ink.inkObject(drawing.samples,drawing.start,drawing.color,drawing.stroke,drawing.pressure),type:drawing.tool} : drawing.value;
            // Hold only a mouse tap over a graph so a double-click does not leave ink dots.
            const held=save&&isGraphTap(drawing);
            const preview=draft;if(!held)draft?.destroy();
            inkLayer.batchDraw();
            draft = null;
            gesture = null;
            try{if(drawing.captureTarget?.hasPointerCapture(drawing.pointerId))drawing.captureTarget.releasePointerCapture(drawing.pointerId);}catch(_error){}
            if(save && value && (['pen','erase'].includes(value.type)||Math.max(value.width||0,value.height||0,...(value.points||[]).map(Math.abs))>8)){
                if(value.type==='diagram')Object.assign(value,M.snapDiagram(value,boardTop));
                const objectId=drawing.draftId;
                if(held)deferGraphClick(drawing,value,preview);else{publishDraft(drawing,value,true);commit(objectId,value);}
                if(!['pen','erase','line'].includes(value.type))selectPlacement(objectId);
            }else live?.update({draft:null,cancelled:drawing.draftId});
            if(drawing.tool==='erase')refreshMasks();
        } else if(gesture?.type !== "edit") gesture = null;
        if(lastPointer)live?.update({pointer:{...lastPointer,drawing:false}});
        applyPendingSummon();
        status();
    }

    function initializeCanvas(){
        Konva.pixelRatio = M.displayPixelRatio(window.devicePixelRatio,$("workspace").clientWidth,$("workspace").clientHeight);
        Konva.capturePointerEventsEnabled = true;
        stage = new Konva.Stage({container:"boardCanvas",width:$("workspace").clientWidth,height:$("workspace").clientHeight,x:60,y:130});
        laser=window.DSWhiteboardLaser.create({element:$("boardLaser"),view:()=>({x:stage.x(),y:stage.y(),scale:stage.scaleX()}),onChange:value=>live?.update({laser:value})});
        // Originals stay below annotations and are not repainted on each pen movement.
        imageLayer = new Konva.Layer();
        imageLayer.getCanvas().setPixelRatio(1);
        layer = new Konva.Layer();
        inkLayer = new Konva.Layer({listening:false,name:'active-ink'});
        inkLayer.on('draw',capturePeerInkPointers);
        stage.add(imageLayer,layer,inkLayer);
        transformer = new Konva.Transformer({rotateEnabled:true,rotationSnaps:[],rotateAnchorOffset:30,rotateAnchorCursor:'grab',flipEnabled:false,padding:4,
            borderStroke:"#2563eb",anchorStroke:"#2563eb",anchorSize:8,
            boundBoxFunc:(oldBox,next) => transformer?.getActiveAnchor()==='rotater'?next:next.width<8 || next.height<8 || next.width>10000 || next.height>10000 ? oldBox : next});
        layer.add(transformer);
        transformer.on('transformstart',beginRotation);
        transformer.on('transform',()=>{if(gesture?.type==='rotate')gesture.items.forEach(item=>{updatePhoto(item.id);positionCalculator(item.id);});});
        transformer.on('transformend',finishRotation);
        selectionBox=new Konva.Rect({name:'selection-region',stroke:'#2563eb',strokeWidth:1,strokeScaleEnabled:false,dash:[6,4],fill:'rgba(37,99,235,.025)',visible:false});
        layer.add(selectionBox);
        selectionBox.on('dblclick dbltap pointerdblclick',()=>{if(selectionIds.size===1)editBoardObject(selected);});
        marquee=new Konva.Rect({stroke:'#2563eb',strokeWidth:1,strokeScaleEnabled:false,dash:[5,4],fill:'rgba(37,99,235,.08)',visible:false,listening:false});inkLayer.add(marquee);
        vertexHandles=new Konva.Group({name:'vertex-handles',visible:false});layer.add(vertexHandles);
        lasso=new Konva.Line({stroke:'#2563eb',strokeWidth:1,strokeScaleEnabled:false,dash:[5,4],fill:'rgba(37,99,235,.08)',closed:true,visible:false,listening:false});inkLayer.add(lasso);
        stage.on("pointerdown",startDrawing);
        stage.on("pointermove",moveDrawing);
        stage.container().addEventListener('pointermove',trackPointer);
        stage.container().addEventListener('pointerrawupdate',trackPointer);
        stage.container().addEventListener('pointerenter',trackPointer);
        stage.container().addEventListener('pointerdown',trackPointer);
        // Stylus side buttons and long presses must not open the browser's image menu.
        stage.container().addEventListener('contextmenu',event=>event.preventDefault());
        bindMiddlePan();
        stage.container().addEventListener('dblclick',event=>{
            if(!isTeacher||event.button!==0)return;
            const rect=stage.container().getBoundingClientRect(),point={x:event.clientX-rect.left,y:event.clientY-rect.top};
            if(tool==='select'&&selectionIds.size===1){
                const box=nodes.get(selected)?.getClientRect();
                if(box&&point.x>=box.x&&point.x<=box.x+box.width&&point.y>=box.y&&point.y<=box.y+box.height){editBoardObject(selected);event.preventDefault();return;}
            }
            const key=graphAt(point,true);
            if(tool==='pen'&&[...graphClickDrafts.values()].filter(pending=>pending.drawing.graphClick===key).length<2)return;
            if(key&&editGraphObject(key)){event.preventDefault();event.stopPropagation();}
        });
        stage.on('pointerdblclick',event=>{
            if(event.evt.pointerType!=='touch'||!['hand','select'].includes(tool))return;
            const key=graphAt(stage.getPointerPosition(),true);if(key&&editVectorObject(key))event.evt.preventDefault();
        });
        document.addEventListener('pointerdown',event=>{
            if(event.target.closest('#boardCanvas'))return;
            flushGraphClicks();
        },true);
        stage.container().addEventListener('pointerleave',event=>{
            if(!pointerInput.owns(event))return;
            if(gesture?.type==='draw'&&event.pointerId===gesture.pointerId)finishDrawing(true,event);
            lastPointer=null;lastPointerScreen=null;$("localBoardCursor").hidden=true;live?.update({pointer:null});
        });
        stage.on("pointerup pointercancel", event => {
            const wasTouch = pointers.delete(event.evt.pointerId);
            if(wasTouch && pointers.size < 2) pinch = null;
            if(!ignoreTouch && !(gesture?.type==='draw' && event.evt.pointerId!==gesture.pointerId)) finishDrawing(event.type !== "pointercancel"||gesture?.type==='draw',event.type==='pointercancel'?null:event.evt);
            if(!pointers.size) ignoreTouch = false;
        });
        window.addEventListener('pointerup',event=>{
            if(gesture?.type==='draw'&&event.pointerId===gesture.pointerId&&!ignoreTouch)finishDrawing(true,event);
            if(gesture?.type==='lasso'&&event.pointerId===gesture.pointerId)finishDrawing(true,event);
        });
        window.addEventListener('pointercancel',event=>{
            if(gesture?.type==='draw'&&event.pointerId===gesture.pointerId)finishDrawing(true);
            if(gesture?.type==='lasso'&&event.pointerId===gesture.pointerId)finishDrawing(false);
        });
        stage.container().addEventListener('lostpointercapture',event=>{
            if(gesture?.type==='draw'&&event.pointerId===gesture.pointerId)finishDrawing(true);
        });
        window.addEventListener('pointermove',event=>{
            if(gesture?.type!=='draw'||event.pointerId!==gesture.pointerId||stage.container().contains(event.target))return;
            const input=drawingInput(event);updateDraft(input.point,input.event);if(input.exited)finishDrawing(true);
        });
        stage.on("wheel", event => {
            event.evt.preventDefault();
            stopFollowing();
            if(gesture?.type==='draw') finishDrawing(true);
            if(event.evt.ctrlKey || event.evt.metaKey) zoomTo(stage.scaleX()*Math.exp(-event.evt.deltaY*.005),stage.getPointerPosition(),true);
            else { stage.position({x:stage.x()-event.evt.deltaX,y:stage.y()-event.evt.deltaY}); requestView(); }
        });
        new ResizeObserver(() => {
            if(!$("workspace").clientWidth||!$("workspace").clientHeight)return;
            canvasRect=stage.container().getBoundingClientRect();
            stage.size({width:$("workspace").clientWidth,height:$("workspace").clientHeight});
            const ratio=M.displayPixelRatio(window.devicePixelRatio,stage.width(),stage.height());
            [imageLayer,layer,inkLayer].forEach(item=>{
                const target=item===imageLayer?1:ratio;
                if(item.getCanvas().getPixelRatio()!==target)item.getCanvas().setPixelRatio(target);
            });
            updateView();
        }).observe($("workspace"));
        new ResizeObserver(()=>{
            const bar=document.querySelector('.board-toolbar');
            $("workspace").style.setProperty('--geometry-top',`${bar.offsetTop+bar.offsetHeight+8}px`);
        }).observe(document.querySelector('.board-toolbar'));
        new ResizeObserver(()=>{if(isTeacher&&!$("geometryToolbar").hidden)updateView();}).observe($("geometryToolbar"));
        new ResizeObserver(()=>{if(!$("chemistryToolbar").hidden)updateView();}).observe($("chemistryToolbar"));
        new ResizeObserver(()=>{
            const height=Math.ceil(document.querySelector('.board-header').getBoundingClientRect().height);
            if(height)$("boardApp").style.setProperty('--board-header-height',`${height}px`);
        }).observe(document.querySelector('.board-header'));
        live=window.DSWhiteboardLive.connect({request,clientId,onFrames:renderLiveFrames,
            onRevision:revision=>{if(revision>cursor&&!polling&&!exporting)poll();}});
        updateView();
    }

    async function refreshPresence(){
        if(stopped||!boardId||$("boardApp").dataset.view==='library'||Date.now()-lastHeartbeat<15000||presenceRequests.has(boardId))return;
        const key=boardId,roomGeneration=generation;lastHeartbeat=Date.now();
        const pending=request(`/api/boards/${encodeURIComponent(key)}/presence`,{method:'POST',body:JSON.stringify({client_id:clientId})});presenceRequests.set(key,pending);
        try{
            const presence=await pending;if(roomGeneration!==generation)return;
            lessonTimer.sync(presence.lesson_clock);updateHeaderTime();renderParticipants(presence.members||[]);
            if(!isTeacher&&!document.hidden)await refreshRooms();
        }catch(_error){if(roomGeneration===generation)lastHeartbeat=0;}
        finally{if(presenceRequests.get(key)===pending)presenceRequests.delete(key);}
    }

    function leavePresence(){
        const key=boardId;if(!key)return;
        const send=()=>request(`/api/boards/${encodeURIComponent(key)}/presence`,{method:'POST',keepalive:true,body:JSON.stringify({client_id:clientId,active:false})}).catch(()=>{});
        const pending=presenceRequests.get(key);if(pending)void pending.catch(()=>{}).then(send);else void send();
    }

    async function poll(){
        clearTimeout(pollTimer);
        if(stopped || !boardId || document.hidden || polling || exporting) return;
        polling = true;
        const currentGeneration = generation;
        try {
            const result = await request(`${endpoint()}?after=${cursor}`);
            if(currentGeneration !== generation) return;
            if(result.reset){
                records.clear(); nodes.forEach(node=>node.destroy()); nodes.clear();
                Theme.surfaces([]);
                photos.clear(); $("boardImages").replaceChildren(); deselect();
                [...calculators.keys()].forEach(cleanupCalculator);
                undo.length = 0; redo.length = 0;
            }
            if(!topInitialized&&result.changes.length>40){
                await restoreChanges(result.changes,currentGeneration);
                if(currentGeneration===generation)updateView();
            }
            else applyChanges(result.changes);
            if(currentGeneration!==generation)return;
            if(!topInitialized||result.reset){
                const first=!topInitialized;
                boardTop=M.topBoundary([...records.values()].map(record=>record.object));topInitialized=true;
                boardBottomDirty=true;
                if(first&&!restoreRememberedView()&&!gesture){
                    const header=[...records.values()].map(record=>record.object).find(value=>value?.type==='header'&&value.y>=boardTop&&value.y<=boardTop+112);
                    if(header)positionTask(header,boardTop);
                    else if(nodes.size){
                        const content=contentBounds(),scale=Math.max(.15,Math.min(1,(stage.width()-32)/Math.max(600,content.width)));
                        stage.scale({x:scale,y:scale});
                        stage.position({x:(stage.width()-content.width*scale)/2-content.x*scale,y:workspaceTop()+12-content.y*scale});
                    }else stage.y(workspaceTop()-boardTop*stage.scaleY());
                }
                updateView();
            }
            if(!viewReady){viewReady=true;rememberBoardView();}
            cursor = result.board.revision;
            const room=rooms.find(room=>room.id===boardId);if(room)Object.assign(room,result.board);
            if($("currentBoardTitle").textContent!==result.board.title)$("currentBoardTitle").textContent=result.board.title;
            lessonTimer.sync(result.board.lesson_clock);
            updateHeaderTime();
            roomPicker?.rooms(rooms,boardId,ownerId);
            homeworkPanel?.sync(result.board);
            emptyPolls = result.changes.length ? 0 : emptyPolls+1;
            renderParticipants(result.members||[]);
            pollFailures=0;online=writeFailures===0;
            await refreshPresence();
            if(queue.length&&!sending&&!writeFailures)drain();
        } catch(error){
            if(currentGeneration === generation){ pollFailures++;if(pollFailures>=2)online=false;if(error.status===404&&!deletingBoard) lockAccess('Ta tablica została usunięta.',true); }
        } finally {
            polling = false;
            if(currentGeneration===generation)applyPendingSummon();
            status();
            if(boardId&&!stopped&&!document.hidden)pollTimer=setTimeout(poll,currentGeneration!==generation?0:pollFailures?Math.min(7000,500*2**Math.min(pollFailures-1,4)):emptyPolls>3?3000:1500);
        }
    }

    async function loadBoard(next){
        if(dirty()||gesture||pinch){ toast("Poczekaj na zapisanie zmian."); return; }
        if(next!==boardId)leavePresence();
        arrowPan?.stop();
        rememberBoardView();viewReady=false;
        openingView=viewMemory.open(currentUser.id,next);
        creatingBoard=false;
        historyRepeat?.stop();
        homeworkPanel?.reset();
        clearInterval(libraryTimer);libraryEpoch++;
        $("boardLibrary").hidden=true;$("workspace").hidden=false;$("boardApp").dataset.view='board';
        window.DSWhiteboardSiteNav.hide();
        $("currentBoardTitle").hidden=isTeacher;
        $("boardApp").style.setProperty('--board-header-height',`${Math.ceil(document.querySelector('.board-header').getBoundingClientRect().height)}px`);
        stage.size({width:$("workspace").clientWidth,height:$("workspace").clientHeight});
        canvasRect=stage.container().getBoundingClientRect();
        fitReturn=null;setFitLabel(false);
        placementSelection=null;
        closeInlineEditors();
        generation++;
        pendingSummon=null;imageDropPoint=null;$("imageDropTarget").hidden=true;
        boardBottomDirty=true;boardBottom=0;lessonTimer.reset();
        live?.close();
        clearTimeout(pollTimer);
        finishDrawing(false);
        boardId = next;
        updateToolCursor();
        personalBoard=Boolean(next&&rooms.find(room=>room.id===next)?.personal_owner_id===currentUser.id);
        $("boardApp").dataset.personal=String(personalBoard);$("currentBoardTitle").hidden=isTeacher&&!personalBoard;
        lessonTimer.sync(rooms.find(room=>room.id===next)?.lesson_clock);
        updateHeaderTime();
        laser?.clear();openBackup();
        materialPoint=null;placingMaterial=false;$("insertionMarker").hidden=true;materialPanel?.reset();
        peerFrames=[];teacherView=null;teacherViewKey='';followTeacher=false;lastPointer=null;lastPointerScreen=null;
        pointerInput.reset();peerTexts.forEach(entry=>{entry.node.destroy();if(entry.url)URL.revokeObjectURL(entry.url);});peerTexts.clear();peerTextSources.clear();
        cancelAnimationFrame(peerInkFrame);peerInkFrame=0;
        peerPointerMotion.clear();
        peerDrafts.forEach(draft=>draft.node.destroy());peerDrafts.clear();
        peerCursors.forEach(cursor=>cursor.remove());peerCursors.clear();$("localBoardCursor").hidden=true;
        $("followTeacher").setAttribute('aria-pressed',String(followTeacher));
        if(next)live?.open(next);
        toggleChemistry(false);toggleGeometry(false);document.querySelector('.board-toolbar').classList.remove('tools-expanded');
        $("moreToolsToggle").setAttribute('aria-expanded','false');
        if(!isTeacher)setTool('hand');
        cursor = 0; lastHeartbeat = 0; emptyPolls = 0;pollFailures=writeFailures=0;online=true;
        records.clear(); optimistic.clear(); undo.length=0; redo.length=0;
        Theme.surfaces([]);
        clearTimeout(inkFlushTimer);deferredInk.clear();
        nodes.forEach(node=>node.destroy()); nodes.clear();
        photos.clear(); $("boardImages").replaceChildren();
        [...calculators.keys()].forEach(cleanupCalculator);
        images.forEach(entry => {if(entry.url) URL.revokeObjectURL(entry.url);}); images.clear();
        formulas.forEach(entry=>{if(entry.url)URL.revokeObjectURL(entry.url);});formulas.clear();
        headers.forEach(entry=>URL.revokeObjectURL(entry.url));headers.clear();
        deselect();
        boardTop=0;topInitialized=false;
        stage.scale({x:1,y:1});stage.position({x:60,y:130});
        if(openingView)setRememberedView(openingView);
        updateView();
        $("boardSelect").value = boardId;
        roomPicker?.rooms(rooms,boardId,ownerId);
        homeworkPanel?.sync(rooms.find(room=>room.id===next));
        $("currentBoardTitle").textContent=rooms.find(room=>room.id===next)?.title||'Tablica';
        const url = new URL(location.href);
        url.searchParams.delete('new');
        if(boardId)url.searchParams.set("board",boardId);else url.searchParams.delete('board');
        history.replaceState(null,"",url);
        if(next)stage.container().focus({preventScroll:true});
        await poll();
        if(next&&!stopped)void homeworkPanel?.loadPrevious();
        await backupPrompt();
        if(next&&!isTeacher&&!studentLogoShown&&!stopped){
            studentLogoShown=true;const logo=$("boardHologram");logo.hidden=false;
            logo.addEventListener('animationend',()=>{logo.hidden=true;},{once:true});
            setTimeout(()=>{logo.hidden=true;},2100);
        }
    }

    async function refreshRooms(){
        if(isTeacher&&!ownerId){rooms=[];roomPicker?.rooms(rooms,boardId,ownerId);return [];}
        const result = await request('/api/boards'+(isTeacher&&ownerId?`?owner_id=${ownerId}`:''));
        rooms=result.boards;
        roomPicker?.rooms(rooms,boardId,ownerId);
        return result.boards;
    }

    async function switchStudent(studentId){
        if(studentId===ownerId)return;
        if(dirty()||switchingStudent){toast('Poczekaj na zapisanie zmian.');return;}
        const previous=ownerId,previousRooms=rooms,inLibrary=!$("boardLibrary").hidden;switchingStudent=true;status();
        roomPicker.close();
        try{
            ownerId=studentId;$("studentLinkMenu").hidden=true;status();
            if(inLibrary){libraryEpoch++;$("boardLibraryList").hidden=true;$("boardLibraryStatus").textContent='Wczytywanie...';}
            const boards=await refreshRooms();
            if(inLibrary)await showLibrary();else await loadBoard(boards[0]?.id||'');
            if(!boards.length&&!inLibrary)toast('Dodaj tablicę z dzisiejszą datą.');
        }catch(error){ownerId=previous;rooms=previousRooms;if(inLibrary)renderLibrary(libraryBoards);roomPicker.students(students,ownerId,false);toast(error.message);}
        finally{switchingStudent=false;status();}
    }

    async function newStudentBoard(studentId){
        if(!isTeacher||switchingStudent||!students.some(student=>student.id===studentId))return;
        if(dirty()){toast('Poczekaj na zapisanie zmian.');return;}
        const previous=ownerId,previousRooms=rooms;switchingStudent=true;status();roomPicker.close();
        try{
            const date=new Intl.DateTimeFormat('pl-PL',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'}).format(new Date());
            const result=await request('/api/boards',{method:'POST',body:JSON.stringify({owner_id:studentId,title:'Zajęcia '+date})});
            ownerId=studentId;await refreshRooms();await loadBoard(result.board.id);
        }catch(error){ownerId=previous;rooms=previousRooms;roomPicker.rooms(rooms,boardId,ownerId);toast(error.message);}
        finally{switchingStudent=false;status();}
    }

    async function beginNewBoard(){
        if(!isTeacher||switchingStudent||stopped)return;
        if(dirty()||gesture||pinch){toast('Poczekaj na zapisanie zmian.');return;}
        switchingStudent=true;status();
        try{
            await loadBoard('');
            ownerId=null;rooms=[];creatingBoard=true;
            roomPicker.rooms(rooms,boardId,ownerId);
            const url=new URL(location.href);url.searchParams.set('new','1');history.replaceState(null,'',url);
        }finally{switchingStudent=false;status();}
        $("studentList").querySelector('[data-student]')?.focus({preventScroll:true});
    }

    function renderLibrary(boards){
        $("boardLibraryStudentName").textContent=isTeacher?'Kalendarz':currentUser.display_name;
        $("boardLibraryStatus").textContent=isTeacher?students.length?'':'Brak uczniów.':boards.length?'':'Nie masz jeszcze tablic. Nowa tablica pojawi się tutaj automatycznie.';
        $("boardLibraryList").hidden=false;
        $("libraryAddStudent").hidden=!isTeacher||Boolean(students.length);
        calendar.render(boards,isTeacher?'staff-calendar':ownerId);
    }

    async function refreshLibrary(){
        if(libraryPolling||document.hidden||stopped||$("boardLibrary").hidden)return;
        const epoch=libraryEpoch;libraryPolling=true;
        try{
            const month=calendar.month();
            const result=await request(isTeacher?`/api/boards/calendar?month=${encodeURIComponent(month)}`:'/api/boards');
            if(epoch!==libraryEpoch||$("boardLibrary").hidden||isTeacher&&month!==calendar.month())return;
            libraryBoards=result.boards;
            if(!isTeacher)rooms=result.boards;
            renderLibrary(libraryBoards);
        }catch(error){if(!stopped&&epoch===libraryEpoch)$("boardLibraryStatus").textContent='Brak połączenia. Ponawiam wczytywanie tablic...';}
        finally{libraryPolling=false;}
    }

    async function showLibrary(){
        if(!prepareInline())return;
        if(dirty()||gesture||pinch){toast('Poczekaj na zapisanie zmian.');return;}
        await loadBoard('');
        $("workspace").hidden=true;$("boardLibrary").hidden=false;$("boardApp").dataset.view='library';
        void window.DSWhiteboardSiteNav.show();
        stage.size({width:1,height:1});
        $("currentBoardTitle").textContent=isTeacher?'Tablice':'Moje tablice';$("currentBoardTitle").hidden=false;
        updateHeaderTime();
        renderLibrary(isTeacher?libraryBoards:rooms);
        await refreshLibrary();
        if(!stopped&&!$("boardLibrary").hidden)libraryTimer=setInterval(refreshLibrary,1000);
    }

    function newBoardDialog(){
        if(!isTeacher||!ownerId||dirty())return;
        $("boardTitle").value='';
        $("boardTitleDialogHeading").textContent='Nowe zajęcia';
        $("saveBoardTitle").textContent='Utwórz';
        const chooseOwner=!$("boardLibrary").hidden;
        $("boardOwnerField").hidden=!chooseOwner;$("boardOwner").required=chooseOwner;
        if(chooseOwner){
            $("boardOwner").replaceChildren(...students.map(student=>new Option(student.display_name,String(student.id))));
            $("boardOwner").value=String(ownerId);
        }
        $("newBoardDialog").showModal();
        $("boardTitle").select();
    }

    async function saveBoardTopic(key,title){
        if(!isTeacher||!rooms.some(room=>room.id===key))throw new Error('Nie możesz zmienić tematu tej tablicy.');
        const owner=ownerId;
        const result=await request(`/api/boards/${encodeURIComponent(key)}/info`,{method:'PATCH',body:JSON.stringify({title})});
        if(ownerId===owner){
            rooms=rooms.map(room=>room.id===key?{...room,title:result.board.title}:room);
            roomPicker.rooms(rooms,boardId,ownerId);
            if(key===boardId)$("currentBoardTitle").textContent=result.board.title;
        }
    }

    async function openLibraryBoard(key){
        if(!isTeacher){await loadBoard(key);return;}
        if(dirty()||switchingStudent)return;
        const board=libraryBoards.find(board=>board.id===key);if(!board)return;
        const previous=ownerId,previousRooms=rooms;switchingStudent=true;status();
        try{ownerId=board.owner_id;await refreshRooms();await loadBoard(key);}
        catch(error){ownerId=previous;rooms=previousRooms;throw error;}
        finally{switchingStudent=false;status();}
    }

    async function deleteCurrentBoard(){
        if(!isTeacher||!boardId||dirty())return;
        const selected=rooms.find(room=>room.id===boardId),key=boardId;
        if(!selected||!window.confirm(`Usunąć tablicę „${selected.title}” (${boardDate.format(new Date(selected.created_at))})? Tej operacji nie można cofnąć.`))return;
        if(key!==boardId||dirty())return;
        deletingBoard=true;uploads++;status();
        try{await request(`/api/boards/${encodeURIComponent(key)}`,{method:'DELETE'});await refreshRooms();}
        finally{deletingBoard=false;uploads--;status();$("boardSelect").value=boardId;}
        await loadBoard(rooms[0]?.id||'');toast('Tablica została usunięta.');
    }

    async function insertImage(file,at=null,prepared=false,valid=()=>true,display=null){
        if(!file || !boardId || stopped) return;
        const currentGeneration = generation;
        const indicator=window.DSWhiteboardUpload.indicator($("imageUploadProgress"));let success=false;
        uploads++;
        status();
        try {
            if(!prepared)file=await window.DSWhiteboardImport.compress(file);
            if(currentGeneration!==generation||!valid())return;
            const path=`${endpoint()}/images`,authToken=window.getAuthToken();
            const result=await (access.active?access.upload(path,file,indicator.progress):window.DSWhiteboardUpload.send(new URL(path,window.DS_API_BASE_URL).href,
                {body:file,onProgress:indicator.progress,credentials:true,headers:{'Content-Type':file.type||'application/octet-stream',...(authToken?{Authorization:`Bearer ${authToken}`}:{})}}));
            if(currentGeneration !== generation||!valid()) return;
            const center = worldPoint({x:stage.width()/2,y:stage.height()/2});
            const dropWidth=at&&!display?Math.min(800,Math.max(160,(stage.width()-workspaceLeft()-32)/stage.scaleX()),Math.max(160,(stage.height()-workspaceTop()-70)/stage.scaleX())*result.width/result.height):800;
            const width = Math.min(display?.width??dropWidth,result.width,10000*result.width/result.height), height = result.height*width/result.width;
            const value={type:"image",imageId:result.image_id,x:Math.max(0,Math.min(M.boardWidth-width,round(at?.x??center.x-width/2))),y:Math.max(boardTop,round(at?.y??center.y-height/2)),width:round(width),height:round(height)};
            if(value.y+height>100000)throw new Error('Brak miejsca poniżej obecnej zawartości tablicy.');
            const key=id();commit(key,value);
            selectPlacement(key);
            success=true;
            return value;
        } catch(error){if(error.status===401||error.status===403)lockAccess(access.active?error.message:undefined);toast(error.message);throw error;}
        finally { indicator.close(success);uploads--; status(); }
    }

    function fit(){
        stopFollowing();
        if(fitReturn){
            stage.scale({x:fitReturn.scale,y:fitReturn.scale});stage.position(fitReturn.position);
            fitReturn=null;setFitLabel(false);updateView();return;
        }
        fitReturn={position:{...stage.position()},scale:stage.scaleX()};setFitLabel(true);
        if(!nodes.size){stage.scale({x:1,y:1});stage.position({x:60,y:130});updateView();return;}
        const rect = contentBounds();
        const top=workspaceTop(),height=Math.max(50,stage.height()-top-75);
        const scale = Math.min(2,(stage.width()-48)/Math.max(1,rect.width),height/Math.max(1,rect.height));
        stage.scale({x:Math.max(.15,scale),y:Math.max(.15,scale)});
        stage.position({x:(stage.width()-rect.width*stage.scaleX())/2-rect.x*stage.scaleX(),
            y:top+(height-rect.height*stage.scaleY())/2-rect.y*stage.scaleY()});
        updateView();
    }

    function setFitLabel(active){
        const button=$("fitBoard"),label=active?'Wróć do poprzedniego widoku':'Pokaż całą tablicę';
        button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label',label);button.dataset.tooltip=label;
    }

    function contentBounds(){
        let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
        nodes.forEach(node=>{const r=node.getAttr('worldBounds');x=Math.min(x,r.x);y=Math.min(y,r.y);right=Math.max(right,r.x+r.width);bottom=Math.max(bottom,r.y+r.height);});
        return {x,y,width:right-x,height:bottom-y};
    }

    async function renderPdfRegion(rect){
        nodes.forEach(node=>node.visible(intersects(node.getAttr('worldBounds'),rect)));
        const position=stage.position(),scale=stage.scaleX();let canvas;
        try{
            stage.position({x:0,y:0});stage.scale({x:1,y:1});
            canvas=layer.toCanvas({x:rect.x,y:rect.y,width:rect.width,height:rect.height,pixelRatio:rect.pixelRatio});
        }finally{stage.position(position);stage.scale({x:scale,y:scale});}
        const context=canvas.getContext('2d');context.setTransform(1,0,0,1,0,0);context.globalCompositeOperation='destination-over';
        const media=[...records.values()].filter(record=>isMedia(record.object)).sort((a,b)=>b.order-a.order);
        for(const record of media){
            const value=record.object;
            if(!intersects(M.bounds(value),rect))continue;
            const image=await mediaFor(value);
            context.save();context.translate((value.x-rect.x)*rect.pixelRatio,(value.y-rect.y)*rect.pixelRatio);context.rotate((value.rotation||0)*Math.PI/180);
            context.drawImage(maskedMedia(value,image,record.order),0,0,value.width*rect.pixelRatio,value.height*rect.pixelRatio);context.restore();
        }
        context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);
        context.globalCompositeOperation='source-over';
        for(const {object:value} of records.values()){
            if(value?.type!=='calculator'||!value.resultTex||value.y+value.height<rect.y||value.y>rect.y+rect.height||value.x>rect.x+rect.width||value.x+value.width<rect.x)continue;
            const image=await formulaFor({tex:value.resultTex,fontSize:22,color:'#202631'});
            const fit=Math.min(1,212/image.width,31/image.height);
            context.save();context.translate((value.x-rect.x)*rect.pixelRatio,(value.y-rect.y)*rect.pixelRatio);context.rotate((value.rotation||0)*Math.PI/180);
            context.drawImage(image,18*rect.pixelRatio,76*rect.pixelRatio,image.width*fit*rect.pixelRatio,image.height*fit*rect.pixelRatio);context.restore();
        }
        return canvas;
    }

    async function exportPdf(){
        if(exporting||stopped||!boardId)return;
        if(restoringGeneration===generation||gesture){toast('Poczekaj na zakończenie bieżącej czynności.');return;}
        for(const [key,entry] of peerDrafts)if(entry.settling)finishPeerInk(key,entry);
        if(!nodes.size){toast('Tablica jest pusta.');return;}
        if(dirty()){toast('Poczekaj na zapisanie zmian.');return;}
        flushInk(true);
        const autoDraw=Konva.autoDrawEnabled;Konva.autoDrawEnabled=false;
        exporting=true;uploads++;status();transformer.hide();selectionBox.hide();vertexHandles.hide();$("solidSettings").hidden=true;$("shapeSettings").hidden=true;
        peerDrafts.forEach(draft=>draft.node.hide());
        try {
            await Promise.all([...records.values()].filter(record=>isMedia(record.object)).map(record=>mediaFor(record.object)));
            await Promise.all([...graphRenders]);
            await refreshDrawingTheme();
            const values=[...records.values()].map(record=>record.object).filter(Boolean);
            const headers=values.filter(value=>value.type==='header').sort((a,b)=>a.y-b.y);
            const keepTogether=values.filter(value=>value.type!=='erase').map(M.bounds).concat(headers.map((header,index)=>{
                const pictures=values.filter(value=>value.type==='image'&&(header.groupId?value.groupId===header.groupId:value.x===header.x&&value.y>=header.y&&value.y<(headers[index+1]?.y||Infinity)));
                const boxes=[header,...pictures].map(M.bounds),x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
                return {x,y,width:Math.max(...boxes.map(b=>b.x+b.width))-x,height:Math.max(...boxes.map(b=>b.y+b.height))-y+12};
            }));
            const blob=await window.DSWhiteboardPdf.create(contentBounds(),renderPdfRegion,(n,total)=>toast(`PDF: ${n} / ${total}`),keepTogether);
            const room=rooms.find(room=>room.id===boardId),student=personalBoard?currentUser:isTeacher?students.find(student=>student.id===ownerId):currentUser;
            const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=M.pdfFilename(student?.display_name,room.created_at,room.title);link.click();
            setTimeout(()=>URL.revokeObjectURL(url),10000);toast('PDF zapisany.');
        }catch(error){toast(error.message);}
        finally {Konva.autoDrawEnabled=autoDraw;exporting=false;await refreshDrawingTheme().catch(()=>{});peerDrafts.forEach(draft=>draft.node.show());uploads--;transformer.show();if(selectionIds.size)updateSelection();updateView();imageLayer.draw();layer.draw();status();poll();}
    }

    async function importLesson(data){return importBoardTasks('lessons',data);}

    function positionTask(value,top=value.y){
        const width=value.width||840,scale=Math.min(1,(stage.width()-32)/width);
        stage.scale({x:scale,y:scale});stage.position({x:(stage.width()-width*scale)/2-value.x*scale,y:workspaceTop()+12-top*scale});
    }

    async function importBoardTasks(kind,data){
        if(!boardId||dirty())throw new Error('Poczekaj na zapisanie zmian.');
        const roomGeneration=generation;uploads++;status();
        try {
            const result=await request(`${endpoint()}/${kind}`,{method:'POST',body:JSON.stringify(data)});
            if(roomGeneration!==generation)return {count:0};
            applyChanges(result.changes);
            if(result.board){
                rooms=rooms.map(room=>room.id===boardId?result.board:room);
                roomPicker.rooms(rooms,boardId,ownerId);$("currentBoardTitle").textContent=result.board.title;
            }
            const first=result.changes.find(change=>change.object?.type==='header')||result.changes[0];
            if(first){positionTask(first.object);updateView();}
            return result;
        }finally {uploads--;status();}
    }

    function toggleGeometry(open,explicit=false){
        if(isTeacher&&!explicit)return;
        if(open&&explicit)toggleChemistry(false,false);
        if(open&&explicit&&compactTools()){
            document.querySelector('.board-toolbar').classList.remove('tools-expanded');
            $("moreToolsToggle").setAttribute('aria-expanded','false');
        }
        $("geometryToolbar").hidden=!open;
        $("toggleGeometry").setAttribute('aria-expanded',String(open));
        if(isTeacher&&explicit){try{localStorage.setItem('dsBoardGeometryOpen',String(open));}catch(_error){}}
        if(stage)updateView();
    }

    function toggleChemistry(open,restore=true){
        if(open&&$("toggleChemistry").hidden)return;
        const panel=$("chemistryToolbar"),geometry=$("geometryToolbar");
        if(open){
            if(!boardId||stopped||exporting||!prepareInline())return;
            finishDrawing(true);chemistryReturnGeometry=!geometry.hidden;geometry.hidden=true;
            $("toggleGeometry").setAttribute('aria-expanded','false');
            if(compactTools()){document.querySelector('.board-toolbar').classList.remove('tools-expanded');$("moreToolsToggle").setAttribute('aria-expanded','false');}
        }else if(!panel.hidden){
            if(restore&&chemistryReturnGeometry){geometry.hidden=false;$("toggleGeometry").setAttribute('aria-expanded','true');}
            chemistryReturnGeometry=false;
        }
        panel.hidden=!open;$("toggleChemistry").setAttribute('aria-expanded',String(open));
        if(!open)clearIsotopePreview();
        else if(!$("chemistryIsotopes").hidden)refreshIsotopePreview();
        if(stage)updateView();
    }

    function switchChemistryTab(name){
        const panels={compounds:'chemistryCompounds',glass:'chemistryGlass',isotopes:'chemistryIsotopes'};
        if(!panels[name])return;
        document.querySelectorAll('[data-chemistry-tab]').forEach(button=>{
            const active=button.dataset.chemistryTab===name;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;
        });
        for(const [key,panel] of Object.entries(panels))$(panel).hidden=key!==name;
        $("chemistryToolbar").scrollTop=0;
        if(name==='isotopes')refreshIsotopePreview();else clearIsotopePreview();
        if(stage)updateView();
    }

    function clearIsotopePreview(){
        clearTimeout(isotopeTimer);++isotopeSequence;
        if(isotopePreviewUrl)URL.revokeObjectURL(isotopePreviewUrl);isotopePreviewUrl=null;
        $("isotopePreview").replaceChildren();$("isotopePreview").removeAttribute('aria-busy');$("insertIsotope").disabled=true;
    }

    function refreshIsotopePreview(){
        clearIsotopePreview();$("isotopeError").textContent='';
        const atom=Chemistry.element($("isotopeSymbol").value);$("isotopeAtomic").value=atom?.atomicNumber??'';
        let value;try{value=Chemistry.isotope($("isotopeSymbol").value,Number($("isotopeMass").value));}
        catch(error){$("isotopeError").textContent=error.message;return;}
        const version=isotopeSequence;$("isotopePreview").setAttribute('aria-busy','true');
        isotopeTimer=setTimeout(async()=>{
            try{
                const result=await window.DSWhiteboardMath.render(value.tex,32,'#202631');
                if(version!==isotopeSequence)return;
                isotopePreviewUrl=URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'}));
                const image=document.createElement('img');image.src=isotopePreviewUrl;image.alt=`${value.symbol}, A = ${value.mass}, Z = ${value.atomicNumber}`;
                image.width=result.width;image.height=result.height;$("isotopePreview").replaceChildren(image);$("insertIsotope").disabled=isotopeSaving;
            }catch(error){if(version===isotopeSequence)$("isotopeError").textContent=error.message;}
            finally{if(version===isotopeSequence)$("isotopePreview").removeAttribute('aria-busy');}
        },180);
    }

    async function insertIsotope(event){
        event.preventDefault();
        if(!boardId||stopped||exporting||isotopeSaving||!prepareInline()||!$("isotopeForm").reportValidity())return;
        let isotope;try{isotope=Chemistry.isotope($("isotopeSymbol").value,Number($("isotopeMass").value));}
        catch(error){$("isotopeError").textContent=error.message;return;}
        const roomGeneration=generation,version=isotopeSequence,inkColor=color;
        isotopeSaving=true;$("insertIsotope").disabled=true;uploads++;status();
        try{
            const result=await window.DSWhiteboardMath.render(isotope.tex,32,inkColor);
            if(roomGeneration!==generation||version!==isotopeSequence||stopped)return;
            if(compactTools())toggleChemistry(false);
            finishDrawing(true);closeInlineEditors();
            const position=graphPosition(result.width,result.height),key=id();
            const value={type:'formula',tex:isotope.tex,fontSize:32,color:inkColor,stroke:2,width:result.width,height:result.height,x:position.x,y:position.y};
            commit(key,value);revealGraph(value);selectPlacement(key);
        }catch(error){if(roomGeneration===generation)$("isotopeError").textContent=error.message;}
        finally{isotopeSaving=false;uploads--;status();if(!$("chemistryToolbar").hidden&&!$("chemistryIsotopes").hidden)refreshIsotopePreview();}
    }

    function refreshChemistryTemplates(){
        const input=$("chemistryCarbons"),count=Number(input.value),valid=input.checkValidity()&&Number.isInteger(count);
        document.querySelectorAll('[data-chemical]').forEach(button=>{
            const definition=Chemistry.templates.find(item=>item.id===button.dataset.chemical);
            if(!definition.chain)return;
            button.disabled=!valid||count<(definition.min||2);
            button.firstElementChild.outerHTML=Chemistry.preview(definition.id,valid?Math.max(definition.min||2,count):6);
        });
    }

    function insertChemical(shape){
        if(!boardId||stopped||exporting||!prepareInline())return;
        const definition=Chemistry.templates.find(item=>item.id===shape);if(!definition)return;
        const carbons=Number($("chemistryCarbons").value);
        if(definition.chain&&(!$("chemistryCarbons").reportValidity()||!Number.isInteger(carbons)||carbons<(definition.min||2)))return;
        if(compactTools())toggleChemistry(false);
        finishDrawing(true);closeInlineEditors();
        const size=Chemistry.size(shape,carbons),fit=Math.min(1,Math.max(120,stage.width()-workspaceLeft()-32)/(size.width*stage.scaleX()),Math.max(100,stage.height()-workspaceTop()-90)/(size.height*stage.scaleY()));
        const width=round(size.width*fit),height=round(size.height*fit),position=graphPosition(width,height),key=id();
        const value={type:'diagram',shape,x:position.x,y:position.y,width,height,color,stroke:2,...(definition.chain?{carbons}:{})};
        commit(key,value);revealGraph(value);selectPlacement(key);
    }

    function buildChemistryTools(){
        const groups=new Map();
        Chemistry.templates.forEach(definition=>{
            let group=groups.get(definition.group);
            if(!group){
                group=document.createElement('div');group.className='chemistry-group';group.dataset.group=definition.group;group.setAttribute('role','group');group.setAttribute('aria-label',definition.group);
                const heading=document.createElement('h3');heading.textContent=definition.group;group.append(heading);groups.set(definition.group,group);$(definition.glass?'chemistryGlass':'chemistryTemplates').append(group);
            }
            const button=document.createElement('button');button.type='button';button.className='chemical-template';button.dataset.chemical=definition.id;
            button.setAttribute('aria-label',definition.name);button.dataset.tooltip=definition.name;button.innerHTML=Chemistry.preview(definition.id);
            const label=document.createElement('span');label.textContent=definition.name;button.append(label);
            button.addEventListener('click',()=>insertChemical(definition.id));group.append(button);
        });
        refreshChemistryTemplates();
    }

    function compactTools(){
        return window.matchMedia('(max-width:650px), (max-width:950px) and (max-height:500px)').matches;
    }

    function setGeometryDock(side){
        $("workspace").dataset.geometryDock=side?'side':'top';
        const button=$("geometryDock"),label=side?'Panel u góry':'Panel pionowy';
        button.setAttribute('aria-pressed',String(side));button.setAttribute('aria-label',label);button.dataset.tooltip=label;
        button.firstChild.src=`static/icons/board/panel-${side?'top':'left'}.svg`;
        try{localStorage.setItem('dsBoardGeometryDock',side?'side':'top');}catch(_error){}
        if(stage)updateView();
    }

    function buildMathTools(){
        const figures=[['diagram:triangle','Trójkąt'],['diagram:right-triangle','Trójkąt prostokątny'],
            ['diagram:square','Kwadrat'],['rect','Prostokąt'],['diagram:parallelogram','Równoległobok'],['diagram:diamond','Romb'],
            ['diagram:trapezoid','Trapez równoramienny'],['diagram:right-trapezoid','Trapez prostokątny'],['circle','Okrąg'],['diagram:sector','Wycinek koła'],
            ['diagram:angle','Kąt'],['diagram:number-line','Oś liczbowa'],['diagram:axes','Wykres funkcji'],['vector','Wektor'],['arrow','Strzałka']];
        const solids=[['diagram:cube','Sześcian'],['diagram:cuboid','Prostopadłościan'],['diagram:pyramid','Ostrosłup prawidłowy czworokątny'],['diagram:plane','Płaszczyzna'],
            ['diagram:cylinder','Walec'],['diagram:cone','Stożek'],['diagram:sphere','Kula']];
        for(const [name,items] of [['Figury',figures],['Bryły',solids]]){
            const group=document.createElement('div');group.className='geometry-group';
            const label=document.createElement('span');label.textContent=name;group.appendChild(label);
            items.forEach(([value,title])=>{
                const button=document.createElement('button');button.type='button';button.className='icon-button';
                button.dataset.tool=value;button.dataset.tooltip=title;button.setAttribute('aria-label',title);button.setAttribute('aria-pressed','false');
                button.innerHTML=Geometry.icon(value.replace('diagram:',''));
                group.appendChild(button);
            });
            $("geometryToolbar").appendChild(group);
        }
        const trig=document.createElement('div');trig.className='geometry-group trig-tools';trig.dataset.teacherTool='';
        const trigLabel=document.createElement('span');trigLabel.textContent='Wykresy';trig.appendChild(trigLabel);
        const presets=document.createElement('div');presets.className='graph-presets';trig.appendChild(presets);
        for(const [mode,label] of [['linear','ax+b'],['quadratic','ax²+bx+c'],['polynomial','W(x)']]){
            const button=document.createElement('button');button.type='button';button.className='graph-preset';button.dataset.polynomial=mode;
            button.innerHTML=Geometry.graphPreview(mode);const caption=document.createElement('span');caption.textContent=label;button.appendChild(caption);button.setAttribute('aria-label',mode==='linear'?'Wykres funkcji liniowej':mode==='quadratic'?'Wykres funkcji kwadratowej':'Wykres wielomianu');
            button.addEventListener('click',()=>insertPolynomial(mode));presets.appendChild(button);
        }
        for(const [kind,label,title] of [['sin','sin(x)','Wykres sin(x)'],['cos','cos(x)','Wykres cos(x)'],['tan','tg(x)','Wykres tg(x)'],['cot','ctg(x)','Wykres ctg(x)'],
            ['homographic','1/x','Funkcja homograficzna'],['exponential','aˣ','Funkcja wykładnicza'],['logarithmic','logₐ x','Funkcja logarytmiczna']]){
            const button=document.createElement('button');button.type='button';button.className='graph-preset';button.dataset.trig=kind;
            button.dataset.tooltip=title;button.setAttribute('aria-label',title);button.innerHTML=Geometry.graphPreview(kind);
            const caption=document.createElement('span');caption.textContent=label;button.appendChild(caption);
            button.addEventListener('click',()=>insertFunctionPreset(kind));presets.appendChild(button);
        }
        $("geometryToolbar").appendChild(trig);
        const templates=[
            ['Ułamek',String.raw`\frac{a}{b}`,'a','<mfrac><mi>a</mi><mi>b</mi></mfrac>'],
            ['Pierwiastek',String.raw`\sqrt{x}`,'x','<msqrt><mi>x</mi></msqrt>'],
            ['Potęga','x^{2}','2','<msup><mi>x</mi><mn>2</mn></msup>'],
            ['Indeks dolny','x_{1}','1','<msub><mi>x</mi><mn>1</mn></msub>'],
            ['Symbol Newtona',String.raw`\binom{n}{k}`,'n','<mrow><mo>(</mo><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac><mo>)</mo></mrow>'],
            ['Układ',String.raw`\begin{cases} x+1 & x<0 \\ x^2 & x\ge 0 \end{cases}`,'','<mo>{</mo><mtable><mtr><mtd><mi>a</mi></mtd></mtr><mtr><mtd><mi>b</mi></mtd></mtr></mtable>'],
            ['Pi',String.raw`\pi`,'','<mi>π</mi>'],['Nieskończoność',String.raw`\infty`,'','<mo>∞</mo>'],
            ['Logarytm',String.raw`\log_{a}{x}`,'a','<msub><mi>log</mi><mi>a</mi></msub>'],
            ['Wektor',String.raw`\vec{v}`,'v','<mover><mi>v</mi><mo>→</mo></mover>'],
            ['Suma',String.raw`\sum_{i=1}^{n} a_i`,'','<mo>∑</mo>'],
            ['Całka',String.raw`\int_{a}^{b} f(x)\,dx`,'','<mo>∫</mo>']
        ];
        templates.forEach(([name,tex,focus,markup])=>{
            const button=document.createElement('button');button.type='button';button.setAttribute('aria-label',name);button.title=name;
            button.innerHTML=`<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow>${markup}</mrow></math>`;
            button.addEventListener('mousedown',event=>event.preventDefault());
            button.addEventListener('click',()=>{
                const input=$("mathInput"),start=input.selectionStart;
                input.setRangeText(tex,start,input.selectionEnd,'end');input.focus();
                const offset=focus?tex.indexOf(`{${focus}}`):-1;
                if(offset>=0)input.setSelectionRange(start+offset+1,start+offset+1+focus.length);
                $("mathInput").dispatchEvent(new Event('input',{bubbles:true}));
            });
            $("mathTemplates").appendChild(button);
        });
    }

    function positionInlineEditors(){
        if(!stage)return;
        positionSolidSettings();positionSolidSettings('shapeSettings');
        for(const [name,anchor] of [['text',textAt],['math',mathAt]]){
            const editor=$(name+'Editor');if(editor.hidden||!anchor)continue;
            const scale=stage.scaleX();
            const keyboard=window.mathVirtualKeyboard,keyboardTop=keyboard?.visible?keyboard.boundingRect.top-stage.container().getBoundingClientRect().top:stage.height();
            const bottom=name==='text'?Math.min(stage.height()-76,Number.isFinite(keyboardTop)?keyboardTop-12:stage.height()-76):stage.height()-12;
            if(name==='text'){$("boardText").style.fontSize=`${Number($("textSize").value)*scale}px`;$("boardText").style.maxHeight=`${Math.max(50,bottom-workspaceTop()-54)}px`;editor.style.width='max-content';}
            editor.style.maxWidth=`${Math.max(120,stage.width()-16)}px`;
            const width=Math.min(name==='math'?360:editor.offsetWidth,stage.width()-16);
            if(name==='math')editor.style.width=`${Math.max(120,width)}px`;
            editor.style.left=`${Math.max(8,Math.min(stage.width()-width-8,stage.x()+anchor.x*scale))}px`;
            editor.style.top=`${Math.max(workspaceTop()+(name==='text'?42:10),Math.min(bottom-editor.offsetHeight,stage.y()+anchor.y*scale))}px`;
            if(name!=='text'){
                const image=$("mathPreview").querySelector('img');if(image){image.style.width=`${Number(image.dataset.width)*scale}px`;image.style.height=`${Number(image.dataset.height)*scale}px`;}
            }
        }
        if(!$("graphEditor").hidden&&graphEditing){
            const value=optimistic.get(graphEditing.id)||records.get(graphEditing.id)?.object;
            if(!value)return;
            const editor=$("graphEditor"),scale=stage.scaleX(),width=Math.min(320,stage.width()-16);
            let top=workspaceTop();
            if(compactTools()&&stage.height()-top<180){const bar=document.querySelector('.board-toolbar');top=bar.offsetTop+bar.offsetHeight+8;}
            editor.style.width=`${width}px`;editor.style.maxHeight=`${Math.max(40,stage.height()-top-16)}px`;
            let x=stage.x()+(value.x+value.width)*scale+12,y=stage.y()+value.y*scale;
            if(x+width>stage.width()-8){x=stage.x()+value.x*scale;y=stage.y()+(value.y+value.height)*scale+12;}
            editor.style.left=`${Math.max(8,Math.min(stage.width()-width-8,x))}px`;
            editor.style.top=`${Math.max(top+4,Math.min(stage.height()-editor.offsetHeight-65,y))}px`;
        }
    }

    function editingSource(key){
        return editingText?.id===key&&!$("textEditor").hidden||editingFormula?.id===key&&!$("mathEditor").hidden||peerTextSources.has(key)&&peerTextSources.get(key)===records.get(key)?.version;
    }

    function closeInlineEditors(){
        live?.update({text:null});liveTextId=null;
        textSequence++;clearTimeout(textTimer);textPreview=null;
        const keys=[editingText?.id,editingFormula?.id];
        $("textEditor").hidden=true;$("mathEditor").hidden=true;$("graphEditor").hidden=true;graphEditing=null;
        inlineDraft=false;editingText=null;editingFormula=null;textAt=null;mathAt=null;
        inlineSaving=false;++inlineSession;
        ++mathSequence;clearTimeout(mathTimer);
        if(mathPreviewUrl)URL.revokeObjectURL(mathPreviewUrl);mathPreviewUrl=null;
        $("mathPreview").replaceChildren();
        if(stage)updateGraphScale();
        keys.filter(Boolean).forEach(key=>{photos.get(key)?.removeAttribute('hidden');renderObject(key);});
        if(stage)status();
    }

    function prepareInline(){
        if(inlineDraft&&!$("textEditor").hidden){submitText({preventDefault(){}});return $("textEditor").hidden;}
        if(inlineDraft&&!$("mathEditor").hidden){$("mathInput").focus();return false;}
        if(inlineDraft&&!$("graphEditor").hidden){$($("graphMode").value==='custom'?'graphExpression':'graphA').focus();return false;}
        return true;
    }

    function focusInlineTools(){
        if(!window.matchMedia('(max-width:650px)').matches)return;
        document.querySelector('.board-toolbar').classList.remove('tools-expanded');
        $("moreToolsToggle").setAttribute('aria-expanded','false');toggleGeometry(false);updateView();
    }

    async function openText(at,editing=null){
        if(!isTeacher||!boardId||stopped||!prepareInline())return;
        closeInlineEditors();textAt=editing?{x:editing.before.x,y:editing.before.y}:at;editingText=editing;
        focusInlineTools();
        $("textSize").value=editing?.before.fontSize||24;$("textError").textContent='';
        $("boardText").style.color=Theme.color(editing?.before.color||color,darkTheme);
        $("textEditor").hidden=false;
        liveTextId=id();const session=inlineSession;
        if(editing){nodes.get(editing.id)?.hide();photos.get(editing.id)?.setAttribute('hidden','');}
        positionInlineEditors();layer.batchDraw();$("textEditor").setAttribute('aria-busy','true');
        try{
            const tex=editing?.before.type==='formula'?editing.before.tex:editing?window.DSWhiteboardText.fromText(editing.before.text):'';
            if(!await textController.open(tex,()=>session===inlineSession&&!$("textEditor").hidden))return;
            positionInlineEditors();publishLiveText();void window.DSWhiteboardMath.ensure().catch(()=>{});
        }catch(error){if(session===inlineSession)$("textError").textContent=error.message;}
        finally{if(session===inlineSession)$("textEditor").removeAttribute('aria-busy');}
    }

    function textObject(tex,fontSize,result){
        const before=editingText?.before;
        return {type:'formula',textMode:true,tex,fontSize,x:before?.x??textAt.x,y:before?.y??textAt.y,
            color:before?.color||color,stroke:before?.stroke||2,width:result.width,height:result.height,...(before?.rotation?{rotation:before.rotation}:{})};
    }

    async function submitText(event){
        event.preventDefault();if($("textEditor").hidden||inlineSaving||!$("textForm").reportValidity())return;
        const raw=$("boardText").value||'';if(!window.DSWhiteboardText.content(raw))return;
        const tex=raw,fontSize=Number($("textSize").value),inkColor=editingText?.before.color||color;
        const session=inlineSession,version=textSequence,roomGeneration=generation,before=editingText?.before,key=editingText?.id||liveTextId||id(),expected=editingText?.version||0;
        inlineSaving=true;uploads++;status();$("textError").textContent='';
        try{
            const result=textPreview?.tex===tex&&textPreview.fontSize===fontSize&&textPreview.color===inkColor?textPreview.result:await window.DSWhiteboardMath.render(tex,fontSize,inkColor);
            if(session!==inlineSession||roomGeneration!==generation||version!==textSequence||$("textEditor").hidden)return;
            commit(key,textObject(tex,fontSize,result),before||null,expected);
            closeInlineEditors();selectPlacement(key);
        }catch(error){if(session===inlineSession)$("textError").textContent=error.message;}
        finally{if(session===inlineSession)inlineSaving=false;uploads--;status();}
    }

    function publishLiveText(){
        clearTimeout(textTimer);const version=++textSequence;
        if(!isTeacher||$("textEditor").hidden||!liveTextId){live?.update({text:null});return;}
        const raw=$("boardText").value||'';
        if(!window.DSWhiteboardText.content(raw)){
            textPreview=null;live?.update({text:{id:liveTextId,source_id:editingText?.id||null,base_version:editingText?.version||0,
                object:textObject('',Math.max(12,Math.min(96,Number($("textSize").value)||24)),{width:12,height:12})}});return;
        }
        const tex=raw,fontSize=Math.max(12,Math.min(96,Number($("textSize").value)||24)),inkColor=editingText?.before.color||color,session=inlineSession;
        textTimer=setTimeout(async()=>{
            try{
                const result=await window.DSWhiteboardMath.render(tex,fontSize,inkColor);
                if(version!==textSequence||session!==inlineSession||$("textEditor").hidden)return;
                textPreview={tex,fontSize,color:inkColor,result};$("textError").textContent='';
                live?.update({text:{id:liveTextId,source_id:editingText?.id||null,base_version:editingText?.version||0,object:textObject(tex,fontSize,result)}});
            }catch(error){if(version===textSequence)$("textError").textContent=error.message;}
        },90);
    }

    function openFormula(at,editing=null){
        if(!boardId || stopped || !isTeacher) return;
        if(!prepareInline())return;closeInlineEditors();
        mathAt=editing?{x:editing.before.x,y:editing.before.y}:{x:at.x-100,y:at.y};editingFormula=editing;
        focusInlineTools();
        $("mathInput").value=editing?.before.tex||'';
        $("mathSize").value=editing?.before.fontSize||32;
        $("mathEditor").hidden=false;
        if(editing){nodes.get(editing.id)?.hide();photos.get(editing.id)?.setAttribute('hidden','');}
        positionInlineEditors();$("mathInput").focus();layer.batchDraw();
        queueMathPreview();
    }

    function queueMathPreview(){
        clearTimeout(mathTimer);
        const version=++mathSequence;
        $("submitMath").disabled=true;$("mathError").textContent='';$("mathInput").removeAttribute('aria-invalid');
        if(!$("mathInput").value.trim()){$("mathPreview").replaceChildren();return;}
        mathTimer=setTimeout(async()=>{
            $("mathPreview").setAttribute('aria-busy','true');
            try {
                const result=await window.DSWhiteboardMath.render($("mathInput").value,Number($("mathSize").value),editingFormula?.before.color||color);
                if(version!==mathSequence || $("mathEditor").hidden) return;
                if(mathPreviewUrl)URL.revokeObjectURL(mathPreviewUrl);
                mathPreviewUrl=URL.createObjectURL(new Blob([result.svg],{type:'image/svg+xml'}));
                const image=document.createElement('img');image.src=mathPreviewUrl;image.alt='Podgląd wzoru';
                image.dataset.width=result.width;image.dataset.height=result.height;
                $("mathPreview").replaceChildren(image);$("submitMath").disabled=false;
                positionInlineEditors();
            } catch(error){
                if(version!==mathSequence) return;
                $("mathPreview").replaceChildren();$("mathError").textContent=error.message;
                $("mathInput").setAttribute('aria-invalid','true');
            } finally {if(version===mathSequence)$("mathPreview").removeAttribute('aria-busy');}
        },180);
    }

    async function submitFormula(event){
        event.preventDefault();
        if($("mathEditor").hidden||inlineSaving||!$("mathForm").reportValidity())return;
        const roomGeneration=generation,before=editingFormula?.before,editing=editingFormula;
        const session=inlineSession,version=mathSequence;inlineSaving=true;
        const tex=$("mathInput").value,fontSize=Number($("mathSize").value),inkColor=before?.color||color;
        $("submitMath").disabled=true;uploads++;status();
        try {
            const result=await window.DSWhiteboardMath.render(tex,fontSize,inkColor);
            if(roomGeneration!==generation || $("mathEditor").hidden || session!==inlineSession || version!==mathSequence) return;
            const value={type:'formula',tex,fontSize,color:inkColor,stroke:2,width:result.width,height:result.height,
                x:before?.x??round(mathAt.x),y:before?.y??Math.max(boardTop,round(mathAt.y))};
            const objectId=editing?.id||id();
            commit(objectId,value,before||null,editing?.version||0);
            closeInlineEditors();selectPlacement(objectId);
        } catch(error){$("mathError").textContent=error.message;}
        finally {if(session===inlineSession)inlineSaving=false;uploads--;status();}
    }

    function bindControls(){
        historyRepeat=window.DSWhiteboardHistory.repeat(()=>historyAction(false),()=>{
            const target=document.activeElement;
            return Boolean(boardId&&!stopped&&!switchingStudent&&!document.hidden&&$("boardLibrary").hidden&&$("boardPickerMenu").hidden&&!document.querySelector('dialog[open]')
                &&!target?.isContentEditable&&!/INPUT|TEXTAREA|SELECT/.test(target?.tagName)&&!target?.closest('.shared-calculator,.inline-editor,#studentList,#boardTabs'));
        });
        arrowPan=window.DSWhiteboardView.arrows({
            move:(x,y)=>{stage.position({x:stage.x()-x,y:stage.y()-y});updateView();},
            allowed:()=>{
                const target=document.activeElement;
                return Boolean(boardId&&viewReady&&!stopped&&!switchingStudent&&!exporting&&!gesture&&!pinch&&!document.hidden&&$("boardLibrary").hidden&&$("boardPickerMenu").hidden&&!document.querySelector('dialog[open]')
                    &&!target?.isContentEditable&&!/INPUT|TEXTAREA|SELECT/.test(target?.tagName)&&!target?.closest('.shared-calculator,.inline-editor,#studentList,#boardTabs'));
            }
        });
        document.addEventListener('pointerdown',()=>arrowPan.stop(),{capture:true});
        window.addEventListener('wheel',()=>arrowPan.stop(),{passive:true});
        buildMathTools();
        buildChemistryTools();
        setTheme(darkTheme);
        $("toggleTheme").addEventListener('click',()=>{if(exporting)return;finishDrawing(true);setTheme(!darkTheme,true);});
        $("drawingTools").addEventListener('click',event=>{
            if(!event.target.closest('button')||!compactTools())return;
            document.querySelector('.board-toolbar').classList.remove('tools-expanded');
            $("moreToolsToggle").setAttribute('aria-expanded','false');updateView();
        });
        for(const [key,tool] of Object.entries(toolKeys)){
            const button=document.querySelector(`[data-tool="${tool}"]`);
            if(!button)continue;
            button.dataset.shortcut=key;
            button.setAttribute('aria-keyshortcuts',key.toUpperCase());
            button.dataset.tooltip=`${button.getAttribute('aria-label')} (${key.toUpperCase()})`;
        }
        const tooltip=document.createElement('div');tooltip.className='board-tool-tooltip';tooltip.setAttribute('role','tooltip');tooltip.hidden=true;document.body.appendChild(tooltip);
        document.addEventListener('pointerover',event=>{
            const button=event.target.closest('[data-tooltip]');
            if(!button||event.pointerType==='touch'){tooltip.hidden=true;return;}
            tooltip.textContent=button.dataset.tooltip;tooltip.hidden=false;
            const rect=button.getBoundingClientRect();
            tooltip.style.left=`${Math.max(4,Math.min(window.innerWidth-tooltip.offsetWidth-4,rect.left+rect.width/2-tooltip.offsetWidth/2))}px`;
            tooltip.style.top=`${Math.min(window.innerHeight-tooltip.offsetHeight-4,rect.bottom+8)}px`;
        });
        document.addEventListener('pointerout',event=>{if(event.target.closest('[data-tooltip]'))tooltip.hidden=true;});
        document.addEventListener('pointerdown',()=>{tooltip.hidden=true;});
        document.querySelectorAll("[data-tool]").forEach(button=>button.addEventListener("click",()=>{
            chooseTool(button.dataset.tool);
            if(button.closest('#geometryToolbar') && window.matchMedia('(max-width:650px)').matches) toggleGeometry(false);
        }));
        $("toggleGeometry").addEventListener('click',()=>toggleGeometry($("geometryToolbar").hidden,true));
        $("toggleChemistry").addEventListener('click',()=>toggleChemistry($("chemistryToolbar").hidden));
        $("closeChemistry").addEventListener('click',()=>toggleChemistry(false));
        $("chemistryCarbons").addEventListener('input',refreshChemistryTemplates);
        document.querySelectorAll('[data-chemistry-tab]').forEach(button=>{
            button.addEventListener('click',()=>switchChemistryTab(button.dataset.chemistryTab));
            button.addEventListener('keydown',event=>{
                if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
                event.preventDefault();const tabs=[...document.querySelectorAll('[data-chemistry-tab]')],index=tabs.indexOf(button);
                const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
                switchChemistryTab(tabs[next].dataset.chemistryTab);tabs[next].focus();
            });
        });
        for(const key of ['isotopeSymbol','isotopeMass'])$(key).addEventListener('input',refreshIsotopePreview);
        $("isotopeForm").addEventListener('submit',insertIsotope);
        $("geometryDock").addEventListener('click',()=>setGeometryDock($("workspace").dataset.geometryDock!=='side'));
        geometryDockMedia.addEventListener('change',()=>{if(stage)updateView();});
        $("graphForm").addEventListener('submit',submitGraph);
        $("addGraphFunction").addEventListener('click',()=>{if(graphEditing)showGraphFunction(M.graphFunctions(graphEditing.before).length);});
        $("graphFunctionTabs").addEventListener('click',event=>{
            const tab=event.target.closest('[data-function-index]');if(tab)showGraphFunction(Number(tab.dataset.functionIndex));
        });
        $("graphFunctionTabs").addEventListener('keydown',event=>{
            if(!graphEditing||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const tabs=[...$("graphFunctionTabs").children],index=tabs.indexOf(document.activeElement);if(index<0)return;
            event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
            showGraphFunction(next);$("graphFunctionTabs").children[graphEditing.index]?.focus();
        });
        $("graphMode").addEventListener('change',()=>{graphModeChanged(true);inlineDraft=true;status();});
        $("graphAbsolute").addEventListener('click',()=>{
            const custom=$("graphMode").value==='custom';
            $("graphMode").value='custom';graphModeChanged(true);const input=$("graphExpression"),start=custom?(input.selectionStart??input.value.length):0,end=custom?(input.selectionEnd??start):input.value.length;
            input.setRangeText(`\\left|${input.value.slice(start,end)||'x'}\\right|`,start,end,'end');input.dispatchEvent(new Event('input'));input.focus();
        });
        for(const key of ['graphName','graphExpression','graphA','graphB','graphC','graphD'])$(key).addEventListener('input',previewGraph);
        $("editGraph").addEventListener('click',()=>{
            const record=records.get(selected);
            if(record?.object?.shape==='axes'&&!optimistic.has(selected))openGraph({id:selected,before:clone(record.object),version:record.version});
        });
        document.querySelector('[data-tool="text"]').dataset.tooltip='Tekst (T)';
        $("moreToolsToggle").addEventListener('click',()=>{
            const open=document.querySelector('.board-toolbar').classList.toggle('tools-expanded');
            $("moreToolsToggle").setAttribute('aria-expanded',String(open));
            if(!open){toggleGeometry(false);materialPanel?.setOpen(false);}
            updateView();
        });
        roomPicker=window.DSWhiteboardRoomPicker.bind({student:student=>creatingBoard?newStudentBoard(student):switchStudent(student),
            board:async key=>{try{await loadBoard(key);}catch(error){toast(error.message);}},
            quickNew:newStudentBoard,
            newBoard:()=>newBoardDialog(),saveTopic:saveBoardTopic,canRename:()=>isTeacher&&!switchingStudent&&!stopped,error:message=>toast(message),
            deleteBoard:()=>deleteCurrentBoard().catch(error=>toast(error.message))});
        ['axisXStep','axisYStep'].forEach(field=>$(field).addEventListener('change',()=>{
            if(!isTeacher||!$(field).checkValidity())return;
            const record=records.get(selected);
            if(record?.object?.shape==='axes'&&!optimistic.has(selected)){
                commit(selected,{...record.object,xStep:axisStep('axisXStep'),yStep:axisStep('axisYStep')},record.object,record.version);
            }
        }));
        for(const [id,field] of [['axisXName','xAxisLabel'],['axisYName','yAxisLabel']])$(id).addEventListener('change',()=>{
            const input=$(id),record=records.get(selected);if(!isTeacher||record?.object?.shape!=='axes'||optimistic.has(selected)||stopped||!input.reportValidity())return;
            const label=input.value.trim();if(!label){input.setCustomValidity('Podaj oznaczenie osi.');input.reportValidity();return;}
            input.setCustomValidity('');commit(selected,{...record.object,[field]:label},record.object,record.version);
        });
        for(const id of ['axisXName','axisYName'])$(id).addEventListener('input',()=>$(id).setCustomValidity(''));
        window.DSWhiteboardExams.bind({request,endpoint,ready:()=>isTeacher&&Boolean(boardId)&&!stopped,
            level:()=>students.find(student=>student.id===ownerId)?.level,
            createdAt:()=>rooms.find(room=>room.id===boardId)?.created_at});
        $("insertCalculator").addEventListener('click',()=>{
            const center=worldPoint({x:stage.width()/2,y:stage.height()/2});
            const key=id();commit(key,{type:'calculator',x:round(center.x-124),y:Math.max(boardTop,round(center.y-181)),width:248,height:362,color:'#202631',stroke:2,expression:'',result:''});
            calculators.get(key)?.focus({preventScroll:true});
        });
        materialPanel=window.DSWhiteboardMaterials.bind({request,importLesson,insertImage,endpoint,board:()=>boardId,
            importExam:data=>importBoardTasks('exam-tasks',data),
            owner:()=>ownerId,point:()=>materialPoint,importTasks:data=>importBoardTasks('student-tasks',data),
            choosePoint:()=>{if(!prepareInline())return false;materialPreviousTool=tool;placingMaterial=true;setTool('hand');materialPanel.setOpen(false);stage.container().style.cursor='crosshair';return true;},
            resetPoint:()=>{if(placingMaterial)setTool(materialPreviousTool);materialPoint=null;placingMaterial=false;$("insertionMarker").hidden=true;}});
        document.querySelectorAll('[data-line-style]').forEach(button=>button.addEventListener('click',()=>{
            lineStyle=button.dataset.lineStyle;
            document.querySelectorAll('[data-line-style]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        }));
        $("insertFormula").addEventListener('click',()=>openFormula(worldPoint({x:stage.width()/2,y:stage.height()/2})));
        const markInline=()=>{inlineDraft=true;if(!$("graphEditor").hidden)$("graphError").textContent='';positionInlineEditors();status();};
        for(const key of ['graphName','graphExpression','graphXStep','graphYStep','graphA','graphB','graphC','graphD'])$(key).addEventListener('input',markInline);
        const textChanged=()=>{if($("textEditor").hidden)return;markInline();publishLiveText();};
        textController=window.DSWhiteboardText.bind($("boardText"),{change:textChanged,resize:positionInlineEditors,submit:()=>void submitText({preventDefault(){}}),cancel:()=>{closeInlineEditors();$("boardCanvas").focus();}});
        new ResizeObserver(()=>{if(!$("textEditor").hidden)positionInlineEditors();}).observe($("boardText"));
        $("textSize").addEventListener('input',textChanged);
        $("mathInput").addEventListener('input',()=>{markInline();queueMathPreview();});
        $("mathSize").addEventListener('input',()=>{markInline();queueMathPreview();});
        $("mathForm").addEventListener('submit',submitFormula);
        $("textForm").addEventListener('submit',submitText);
        document.querySelectorAll('[data-cancel-editor]').forEach(button=>button.addEventListener('click',closeInlineEditors));
        for(const name of ['text','math','graph'])$(name+'Editor').addEventListener('keydown',event=>{
            if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeInlineEditors();$("boardCanvas").focus();}
            if(event.key==='Enter'&&(name==='math'&&!event.shiftKey||event.ctrlKey||event.metaKey)){
                event.preventDefault();event.stopPropagation();$(name+'Form').requestSubmit();
            }
        });
        document.addEventListener('pointerdown',event=>{
            if(event.button!==0||event.target.closest('.inline-editor,.board-toolbar,.geometry-toolbar,.zoom-toolbar,.axes-settings,.ML__keyboard,.ML__popover,.ML__menu,dialog'))return;
            if(!$("textEditor").hidden){if(window.DSWhiteboardText.content($("boardText").value||''))void submitText({preventDefault(){}});else closeInlineEditors();}
            if(!$("mathEditor").hidden){
                if(!$("mathInput").value.trim())closeInlineEditors();
                else if(!$("submitMath").disabled)void submitFormula({preventDefault(){}});
            }
        },true);
        const chooseColor = (next,apply=true) => {
            color=next.toLowerCase();
            document.querySelectorAll("[data-color]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.color===color)));
            $("customColor").value=color;
            positionLocalPointer();
            if(apply)recolorSelection(color);
        };
        const palette=$("colorPalette");
        palette.addEventListener('beforetoggle',event=>{
            if(event.newState!=='open')return;
            const rect=$("colorToggle").getBoundingClientRect();
            palette.style.left=`${Math.max(8,Math.min(innerWidth-248,rect.left))}px`;
            palette.style.top=`${Math.min(innerHeight-180,rect.bottom+8)}px`;
        });
        document.querySelectorAll("[data-color]").forEach(button=>button.addEventListener("click",()=>{chooseColor(button.dataset.color);if(palette.matches(':popover-open'))palette.hidePopover();}));
        $("customColor").addEventListener("input",event=>chooseColor(event.target.value,false));
        $("customColor").addEventListener("change",event=>recolorSelection(event.target.value.toLowerCase()));
        $("strokeWidth").addEventListener('input',()=>{
            stroke=[1,2,3,4,6,8,12][Number($("strokeWidth").value)];
            $("strokeValue").textContent=String(stroke);$("strokeWidth").setAttribute('aria-valuetext',String(stroke));
            positionLocalPointer();
        });
        $("strokeWidth").addEventListener('change',()=>resizeSelection(stroke));
        for(const [field,flag] of [['solidRadius','showRadius'],['solidHeight','showHeight'],['solidDiagonal','diagonal'],['solidDiagonal2','diagonal2']])$(field).addEventListener('change',()=>{
            const record=records.get(selected);if(!record?.object||optimistic.has(selected)||stopped)return;
            commit(selected,{...record.object,[flag]:$(field).checked},record.object,record.version);
        });
        $("solidPerspective").addEventListener('change',()=>{
            const record=records.get(selected);if(!record?.object||optimistic.has(selected)||stopped)return;
            commit(selected,{...record.object,perspective:$("solidPerspective").checked?'left':'right'},record.object,record.version);
        });
        $("shapeSettings").addEventListener('submit',submitShapeSettings);
        $("sectorShowAngle").addEventListener('change',()=>$("shapeSettings").requestSubmit());
        $("undoBoard").addEventListener("click",()=>historyAction(false));
        $("redoBoard").addEventListener("click",()=>historyAction(true));
        $("redoBoard").setAttribute('aria-keyshortcuts','Control+Y Meta+Y Control+Shift+Z Meta+Shift+Z');
        $("redoBoard").dataset.tooltip='Ponów (Ctrl/Cmd+Y)';
        $("deleteObject").addEventListener("click",deleteSelected);
        $("zoomIn").addEventListener("click",()=>zoomTo(stage.scaleX()*1.25));
        $("zoomOut").addEventListener("click",()=>zoomTo(stage.scaleX()/1.25));
        $("zoomValue").addEventListener("click",()=>zoomTo(1));
        $("followTeacher").addEventListener('click',()=>{
            followTeacher=!followTeacher;$("followTeacher").setAttribute('aria-pressed',String(followTeacher));if(followTeacher)followView();
        });
        $("summonStudent").addEventListener('click',summonStudent);
        $("showStudentWork").addEventListener('click',()=>openStudentWork());
        homeworkPanel=window.DSWhiteboardHomework.bind({request,board:()=>boardId,teacher:isTeacher,onSaved:room=>{
            const cached=rooms.find(value=>value.id===room.id);if(cached)Object.assign(cached,room);
            if(boardId===room.id){homeworkPanel.sync(room);roomPicker?.rooms(rooms,boardId,ownerId);}
        }});
        $("studentWorkDialog").addEventListener('close',closeStudentWork);
        $("studentWorkFrame").addEventListener('load',restoreStudentWorkFrame);
        window.addEventListener('popstate',studentWorkHistoryChanged);
        $("fitBoard").addEventListener("click",fit);
        $("toggleGrid").addEventListener("click",()=>{
            const hidden = $("workspace").classList.toggle("no-grid");
            $("toggleGrid").setAttribute("aria-pressed",String(!hidden));
            drawGrid();
        });
        $("shareBoard").addEventListener('click',()=>{
            $("studentLinkMenu").hidden=!$("studentLinkMenu").hidden;
            $("shareBoard").setAttribute('aria-expanded',String(!$("studentLinkMenu").hidden));
            if(!$("studentLinkMenu").hidden)$("resetStudentLink").focus();
        });
        async function copyStudentLink(rotate){
            if(!isTeacher||!ownerId||copyingStudentLink)return;
            if(rotate&&!confirm('Poprzedni link ucznia przestanie działać. Wygenerować nowy link?'))return;
            const owner=ownerId;$("studentLinkMenu").hidden=true;$("shareBoard").setAttribute('aria-expanded','false');
            copyingStudentLink=true;status();
            try{
                const result=await request(`/api/boards/students/${owner}/access-link`,{method:'POST',body:JSON.stringify({rotate})});
                const url=new URL('tablica.html',location.href);url.hash=new URLSearchParams({access:result.token}).toString();
                await navigator.clipboard.writeText(url.href);toast('Link ucznia skopiowany.');
            }catch(error){toast(error.message);}
            finally{copyingStudentLink=false;status();}
        }
        $("copyStudentLink").addEventListener('click',()=>copyStudentLink(false));
        $("resetStudentLink").addEventListener('click',()=>copyStudentLink(true));
        document.addEventListener('pointerdown',event=>{
            if(!event.target.closest('#shareBoard,#studentLinkMenu')){$("studentLinkMenu").hidden=true;$("shareBoard").setAttribute('aria-expanded','false');}
        });
        $("newBoard").addEventListener("click",()=>newBoardDialog());
        $("boardLibraryButton").addEventListener('click',()=>showLibrary().catch(error=>toast(error.message)));
        $("openPersonalBoard").addEventListener('click',async()=>{
            if(!isTeacher||dirty()||gesture||switchingStudent)return;
            const button=$("openPersonalBoard");button.disabled=true;
            try{const result=await request('/api/boards/personal',{method:'POST',body:'{}'});ownerId=null;rooms=[result.board];await loadBoard(result.board.id);}
            catch(error){toast(error.message);}finally{button.disabled=false;}
        });
        $("boardLibraryList").addEventListener('click',event=>{
            const row=event.target.closest('[data-board]');
            if(!row||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
            event.preventDefault();openLibraryBoard(row.dataset.board).catch(error=>toast(error.message));
        });
        document.querySelectorAll("[data-close]").forEach(button=>button.addEventListener("click",()=>$(button.dataset.close).close()));
        $("newBoardForm").addEventListener("submit",async event=>{
            event.preventDefault();
            const submit=event.submitter; submit.disabled=true;
            try {
                const target=$("boardOwnerField").hidden?ownerId:Number($("boardOwner").value);
                const result=await request('/api/boards',{method:'POST',body:JSON.stringify({title:$("boardTitle").value,owner_id:target})});
                ownerId=result.board.owner_id;
                await refreshRooms(); $("newBoardDialog").close();
                await loadBoard(result.board.id);
            } catch(error){toast(error.message);}
            finally {submit.disabled=false;}
        });
        documentImporter=window.DSWhiteboardImport.bind({insert:insertImage,token:()=>generation,clipboard:false,
            available:()=>Boolean(boardId&&!stopped&&!$("boardApp").hidden&&!$("workspace").hidden),
            ready:()=>Boolean(boardId&&viewReady&&!stopped&&!dirty()&&!gesture&&!pinch&&!switchingStudent&&!$("boardApp").hidden&&!$("workspace").hidden&&!exporting),
            dropPoint:event=>{
                if(viewFrame)updateView();
                const rect=stage.container().getBoundingClientRect();
                return worldPoint({x:(event.clientX-rect.left)*stage.width()/rect.width,y:(event.clientY-rect.top)*stage.height()/rect.height});
            },
            previewDrop:point=>{
                imageDropPoint=point;
                const marker=$("imageDropTarget");marker.hidden=!point;
                if(point)marker.style.transform=`translate(${stage.x()+point.x*stage.scaleX()}px,${stage.y()+point.y*stage.scaleX()}px)`;
            },
            busy:value=>{uploads+=value?1:-1;status();},toast,
            viewport:()=>({width:stage.width()-workspaceLeft(),height:stage.height()-workspaceTop()-70}),
            position:size=>({x:(M.boardWidth-size.width)/2,y:nodes.size?contentBounds().y+contentBounds().height+84:boardTop}),
            focus:value=>{
                stopFollowing();fitReturn=null;setFitLabel(false);stage.scale({x:1,y:1});
                stage.position({x:workspaceLeft()+(stage.width()-workspaceLeft()-value.width)/2-value.x,y:workspaceTop()+16-value.y});updateView();
            }});
        $("exportPdf").addEventListener('click',exportPdf);
        $("restoreBackup").addEventListener('click',restoreBackup);
        $("downloadBackup").addEventListener('click',()=>downloadBackup().catch(backupError));
        $("discardBackup").addEventListener('click',async()=>{try{const session=await backupReady;await session?.discard();await backupPrompt();}catch(error){backupError(error);}});
        window.addEventListener('keydown',constrainLine);window.addEventListener('keyup',constrainLine);
        document.addEventListener("keydown",event=>{
            if(event.ctrlKey||event.metaKey||event.altKey||event.shiftKey)arrowPan.stop();
            if(event.key==='Escape'&&!$("studentLinkMenu").hidden){event.preventDefault();$("studentLinkMenu").hidden=true;$("shareBoard").setAttribute('aria-expanded','false');$("shareBoard").focus();return;}
            if(stopped ||switchingStudent||!$("boardLibrary").hidden||!$("boardPickerMenu").hidden|| document.querySelector("dialog[open]") || event.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)||event.target.closest('.shared-calculator,.inline-editor,#studentList,#boardTabs')) return;
            if(panWithArrow(event))return;
            if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='a'){event.preventDefault();selectAll();return;}
            if(event.code==="Space"){event.preventDefault();spaceHeld=true;}
            if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==="z"){
                event.preventDefault();if(event.shiftKey){historyRepeat.stop();historyAction(true);}else if(!event.repeat)historyRepeat.start();return;
            }
            if((event.ctrlKey||event.metaKey) && !event.altKey && event.key.toLowerCase()==="y"){event.preventDefault();historyAction(true);}
            if(event.key==="Delete" || event.key==="Backspace"){event.preventDefault();deleteSelected();}
            if(event.key==="Escape"){finishDrawing(false);deselect();toggleChemistry(false);toggleGeometry(false);}
            if(!event.ctrlKey&&!event.metaKey&&!event.altKey){
                if(event.key.toLowerCase()==='p'){
                    event.preventDefault();if(!event.repeat)summonStudent();return;
                }
                if(event.key.toLowerCase()==='b'){
                    event.preventDefault();finishDrawing(true);toggleGeometry($("geometryToolbar").hidden,true);return;
                }
                if(event.key.toLowerCase()==='s'){
                    event.preventDefault();finishDrawing(true);document.querySelector('[data-line-style="dashed"]').click();chooseTool('line');toggleGeometry(false);return;
                }
                const next=toolKeys[event.key.toLowerCase()];
                if(next){event.preventDefault();finishDrawing(true);if(next==='line')document.querySelector('[data-line-style="solid"]').click();chooseTool(next);toggleGeometry(false);}
            }
        });
        document.addEventListener("keyup",event=>{arrowPan.release(event.key);if(event.code==="Space")spaceHeld=false;if(['z','Control','Meta','Shift'].includes(event.key)||event.code==='KeyZ')historyRepeat.stop();});
        window.addEventListener("blur",()=>{historyRepeat.stop();arrowPan.stop();spaceHeld=false;finishDrawing(true);flushGraphClicks();lastPointer=null;lastPointerScreen=null;$("localBoardCursor").hidden=true;live?.update({pointer:null});});
        window.addEventListener('pagehide',()=>{leavePresence();historyRepeat.stop();arrowPan.stop();rememberBoardView();viewMemory.flush();});
        window.addEventListener("beforeunload",event=>{rememberBoardView();viewMemory.flush();if(dirty()){event.preventDefault();event.returnValue="";}});
        document.addEventListener("visibilitychange",()=>{
            if(document.hidden){historyRepeat.stop();arrowPan.stop();rememberBoardView();viewMemory.flush();clearTimeout(pollTimer);finishDrawing(true);flushGraphClicks();lastPointer=null;lastPointerScreen=null;$("localBoardCursor").hidden=true;live?.update({pointer:null});}
            else {if(!$("boardLibrary").hidden)refreshLibrary();else{poll();live?.resume();}}
        });
        window.addEventListener("online",()=>{poll();clearTimeout(retryTimer);retryTimer=null;drain();});
    }

    function panWithArrow(event){
        if(!/^Arrow(Left|Right|Up|Down)$/.test(event.key)||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||!boardId||!viewReady||exporting||gesture||pinch)return false;
        event.preventDefault();
        if(!event.repeat){stopFollowing();fitReturn=null;setFitLabel(false);arrowPan.press(event.key);}
        return true;
    }

    function startClock(){
        const clock=$("boardClock"),teacherClock=$("teacherClock"),format=new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'Europe/Warsaw'});
        const update=()=>{
            if(document.hidden)return;
            const now=new Date(),text=format.format(now);
            clock.hidden=isTeacher;
            if(!isTeacher&&clock.textContent!==text){clock.textContent=text;clock.dateTime=now.toISOString();}
            if(isTeacher&&teacherClock.textContent!==text){teacherClock.textContent=text;teacherClock.dateTime=now.toISOString();}
            const stopwatch=$("boardStopwatch"),value=$("boardStopwatchValue");
            const hourEnd=isTeacher&&Number(text.split(':')[1])>=55;
            for(const element of [teacherClock,stopwatch])if(element.dataset.hourEnd!==String(hourEnd))element.dataset.hourEnd=String(hourEnd);
            stopwatch.hidden=!isTeacher||!boardId||personalBoard||$("boardApp").dataset.view==='library';
            if(!stopwatch.hidden)void homeworkPanel?.tick(hourEnd,now.toISOString().slice(0,13));
            const elapsed=lessonTimer.elapsed();
            const duration=[Math.floor(elapsed/3600),Math.floor(elapsed/60)%60,elapsed%60].map(n=>String(n).padStart(2,'0')).join(':');
            if(value.textContent!==duration){value.textContent=duration;value.dateTime=`PT${elapsed}S`;}
        };
        updateHeaderTime=update;clock.hidden=isTeacher;update();setInterval(update,1000);setInterval(refreshPresence,15000);document.addEventListener('visibilitychange',update);
    }

    async function boot(){
        try {
            const auth=await request(access.active?'/api/boards/access':"/api/auth/me");
            if(!auth.authenticated || !['admin','teacher','student'].includes(auth.user?.role)){lockAccess();return;}
            currentUser=auth.user;isTeacher=['admin','teacher'].includes(currentUser.role);
            $("openPersonalBoard").hidden=!isTeacher;
            $("boardLibraryStudentName").textContent=currentUser.display_name;
            $("boardApp").dataset.role=currentUser.role;
            await inkReady;
            $("accessGate").hidden=true; $("boardApp").hidden=false;
            calendar=window.DSWhiteboardCalendar.bind({fragment:access.fragment,formatBytes:M.formatBytes,showDetails:isTeacher,
                onCreate:isTeacher?()=>beginNewBoard():null,canCreate:()=>Boolean(students.length&&!switchingStudent&&!dirty()),
                initialMonth:isTeacher?window.DSWhiteboardCalendar.dayKey(new Date()).slice(0,7):'',
                onMonthChange:()=>{if(isTeacher&&!$("boardLibrary").hidden){libraryEpoch++;void refreshLibrary();}}});
            initializeCanvas(); bindControls();startClock();
            let dock='top';try{dock=localStorage.getItem('dsBoardGeometryDock')||'top';}catch(_error){}setGeometryDock(dock==='side');
            if(isTeacher){let open=true;try{open=localStorage.getItem('dsBoardGeometryOpen')!=='false';}catch(_error){}toggleGeometry(open,true);}
            setTool(isTeacher?'pen':'hand');
            $("followTeacher").hidden=isTeacher;
            $("showLessons").hidden=!isTeacher;
            document.querySelectorAll('[data-teacher-tool]').forEach(button=>{button.hidden=!isTeacher;});
            window.DSWhiteboardToolbar.bind({userId:currentUser.id,onChange:()=>{if(stage)updateView();}});
            $("showStudentWork").hidden=!isTeacher;
            $("backToAccount").href=access.active?'index.html':isTeacher?'admin.html':'profil.html';
            const accountLabel=access.active?'Strona główna':isTeacher?'Mój panel':'Konto';
            $("backToAccount").setAttribute('aria-label',accountLabel);$("backToAccount").dataset.tooltip=accountLabel;
            $("shareBoard").hidden=!isTeacher;
            $("copyStudentLink").hidden=!isTeacher;
            $("boardLibraryButton").hidden=false;$("currentBoardTitle").hidden=isTeacher;
            $("boardSelect").hidden=!isTeacher;$("newBoard").hidden=!isTeacher;
            if(isTeacher){
                students=(await request('/api/boards/students')).students;
                $("studentList").hidden=false;
            }
            const requested=new URLSearchParams(location.search).get("board");
            let requestedPersonal=null;
            if(requested){const result=await request(`/api/boards/${encodeURIComponent(requested)}/info`);ownerId=result.board.owner_id;if(result.board.personal_owner_id===currentUser.id)requestedPersonal=result.board;}
            else ownerId=isTeacher?(students[0]?.id||null):currentUser.id;
            $("boardPicker").hidden=!isTeacher;
            if(isTeacher)roomPicker.students(students,ownerId,false);
            const boards=requestedPersonal?(rooms=[requestedPersonal]):isTeacher&&!requested?[]:await refreshRooms();
            const initial=boards.find(board=>board.id===requested)||boards[0];
            if(!requested&&isTeacher&&new URLSearchParams(location.search).get('new')==='1')await beginNewBoard();
            else if(!requested)await showLibrary();
            else if(initial) await loadBoard(initial.id);
            else status();
        } catch(error){
            if(stopped) return;
            if(error.status===404&&new URLSearchParams(location.search).has('board')){lockAccess('Ta tablica została usunięta.',true);return;}
            console.error('Whiteboard initialization failed',error);
            $("accessGate").hidden=false;
            $("accessGate").textContent="Nie udało się wczytać tablicy. Odśwież stronę.";
            $("boardApp").hidden=true;
        }finally{booting=false;}
    }
    const clipboardTarget=()=>boardId||(booting?new URLSearchParams(location.search).get('board'):null);
    window.DSWhiteboardImport.bindClipboard({token:clipboardTarget,
        available:()=>Boolean(!stopped&&(booting&&clipboardTarget()||boardId&&!$("boardApp").hidden&&!$("workspace").hidden)),
        ready:()=>Boolean(documentImporter&&boardId&&viewReady&&!stopped&&!dirty()&&!gesture&&!pinch&&!switchingStudent&&!$("boardApp").hidden&&!$("workspace").hidden&&!exporting),
        insert:file=>documentImporter.insert(file),toast});
    boot();
})();
