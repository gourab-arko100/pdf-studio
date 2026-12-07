import { useEffect,useRef,useState } from "react";
import { Button } from "@/components/ui/button";
import { deleteAllSessions,deleteSession,listSessions,loadSession,recoveryError,renameSession,saveSession,
  type SavedSession,type SessionInfo,type SessionSnapshot } from "@/lib/intelligence/sessions";
import { fileSize } from "@/lib/pdf/files";

export default function SessionManager({snapshot,resume,close}:{snapshot?:()=>SessionSnapshot;resume:(record:SavedSession)=>void;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [rows,setRows]=useState<SessionInfo[]>([]);
  const [consent,setConsent]=useState(false);
  const [name,setName]=useState("");
  const [rename,setRename]=useState<string|null>(null);
  const [renameValue,setRenameValue]=useState("");
  const [status,setStatus]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const action=useRef(false);
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let active=true;
    dialog.current?.showModal();
    void listSessions().then((sessions)=>{if(active){setRows(sessions);setLoading(false);}}).catch((cause)=>{if(active){setError(recoveryError(cause));setLoading(false);}});
    return ()=>{active=false;};
  },[]);

  function actionRunning(){return action.current||loading;}

  async function act(run:()=>Promise<unknown>,message:string){
    if(actionRunning())return;
    action.current=true;setBusy(true);setError("");setStatus("Updating local sessions...");
    try{await run();setRows(await listSessions());setStatus(message);}
    catch(cause){setStatus("");setError(recoveryError(cause));}
    finally{action.current=false;setBusy(false);}
  }
  return <dialog ref={dialog} className="studio-dialog organizer utility" aria-label="Local sessions"
    onCancel={(event)=>{event.preventDefault();if(!action.current)close();}}>
    <header className="dialog-heading"><h2>Local sessions</h2><Button disabled={busy} onClick={close}>Close manager</Button></header>
    <p>Opt-in recovery stores PDF files, edits, signatures, form values, and OCR results in this browser profile. Other people using the profile may be able to access them. Browser storage can be cleared or evicted.</p>
    {snapshot&&<div className="manage-panel">
      <label>Session name<input value={name} onChange={(event)=>setName(event.target.value)}/></label>
      <label><input type="checkbox" checked={consent} onChange={(event)=>setConsent(event.target.checked)}/> Save this editing session on this device</label>
      <Button variant="primary" disabled={!consent||busy||loading} onClick={()=>void act(async()=>{await saveSession(snapshot(),name);setConsent(false);},"Session saved on this device.")}>Save session</Button>
    </div>}
    {rows.length>0?<ol className="utility-inputs">
      {rows.map((record)=><li key={record.id}>
        <div><strong>{record.name}</strong><br/><small>{new Date(record.modified).toLocaleString()} · about {fileSize(record.bytes)}</small></div>
        <div className="manage-actions">
          {rename===record.id?<><input aria-label="New session name" value={renameValue} onChange={(event)=>setRenameValue(event.target.value)}/>
            <Button disabled={busy} onClick={()=>void act(async()=>{await renameSession(record,renameValue);setRename(null);},"Session renamed.")}>Apply name</Button></>:
            <Button disabled={busy} onClick={()=>{setRename(record.id);setRenameValue(record.name);}}>Rename</Button>}
          <Button disabled={busy} onClick={()=>void act(async()=>resume(await loadSession(record)),"Session restored.")}>Resume</Button>
          <Button disabled={busy} onClick={()=>{if(window.confirm(`Delete “${record.name}” from this device?`))void act(()=>deleteSession(record.id),"Session deleted.");}}>Delete</Button>
        </div>
      </li>)}
    </ol>:loading?<p role="status">Checking saved sessions...</p>:<p>No saved sessions.</p>}
    {!!rows.length&&<Button disabled={busy} onClick={()=>{if(window.confirm("Delete all saved PDF Studio sessions from this browser?"))void act(deleteAllSessions,"All saved sessions deleted.");}}>Delete all sessions</Button>}
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert" className="edit-error">{error}</p>}
  </dialog>;
}

