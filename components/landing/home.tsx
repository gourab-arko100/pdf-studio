import { utilityTitles, type UtilityKind } from "@/lib/management/utility-types";
import { ArrowRight, FileText, FolderOpen, LockKeyhole, ShieldCheck, Upload } from "lucide-react";
import { Brand } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";

const catalog = [
  { title: "Edit PDF", tools: ["PDF Editor", "Annotate PDF", "Sign PDF", "Fill PDF Forms", "Add Watermark"], utilities: [] },
  { title: "Organize PDF", tools: ["Rearrange Pages", "Extract Pages", "Rotate Pages", "Crop PDF", "Add Page Numbers"], utilities: ["merge", "split"] },
  { title: "Convert PDF", tools: [], utilities: ["image-pdf", "pdf-image", "compress"] },
  { title: "Intelligent tools", tools: ["OCR PDF", "Extract Text", "Make Searchable PDF"], utilities: [] },
] satisfies { title: string; tools: string[]; utilities: UtilityKind[] }[];

export function Home({ choose, enter, theme, dragging, error, github, year, openTool, openSessions }: {
  choose: () => void; enter: () => void; theme: React.ReactNode; dragging: boolean; error: string; github?: string; year: number; openTool:(kind:UtilityKind)=>void;openSessions:()=>void;
}) {
  return <div className="home">
    <header className="top-nav"><div className="nav-inner">
      <a href="#" aria-label="PDF Studio home"><Brand /></a>
      <nav aria-label="Main navigation"><a href="#tools">Tools</a><a href="#privacy">Privacy</a>{github && <a href={github}>GitHub</a>}</nav>
      <div className="actions">{theme}<Button onClick={choose}><FolderOpen size={16} /> Open PDF</Button></div>
    </div></header>
    <main>
      <section className="hero shell">
        <div className="hero-copy">
          <h1>Your PDFs.<br /><em>Your control.</em></h1>
          <p>Edit, organize, convert, and search PDFs in your browser.</p>
          <div className="hero-actions"><Button variant="primary" onClick={choose}>Open PDF <ArrowRight size={17} /></Button><Button onClick={enter}>Open Editor</Button></div>
          <p className="hero-note">Open PDF documents. Convert PNG, JPEG, and WebP images to PDF.</p>
        </div>
        <div className="upload-frame">
          <div className="upload-header"><FileText size={17} /> Open a document</div>
          <div className={dragging ? "drop-zone dragging" : "drop-zone"}>
            <span className="upload-icon"><Upload size={26} /></span>
            <h2>Drop your PDF here</h2>
            <p>or choose a document from your device</p>
            <Button variant="primary" onClick={choose}>Browse files <ArrowRight size={16} /></Button>
            {error && <p role="alert" className="inline-error">{error}</p>}
          </div>
          <div className="upload-footer"><LockKeyhole size={15} /> Your file stays on this device.</div>
        </div>
      </section>
      <section className="landing-utilities shell" id="tools">
        <h2>PDF tools</h2>
        <div className="tool-catalog">{catalog.map(({title,tools,utilities})=><section key={title}>
          <h3>{title}</h3>
          {tools.length>0&&<ul>{tools.map((name)=><li key={name}>{name}</li>)}</ul>}
          {utilities.length>0&&<div className="manage-actions">{utilities.map((kind)=>
            <Button key={kind} onClick={()=>openTool(kind)}>{utilityTitles[kind]}</Button>)}</div>}
          {title==="Intelligent tools"&&<p>English and Bengali OCR. Experimental native text editing is available for eligible text runs.</p>}
        </section>)}</div>
      </section>
      <section className="privacy shell" id="privacy">
        <span className="upload-icon"><ShieldCheck size={25} /></span>
        <div><h2>Private by design</h2><p>Files and edits stay in browser memory during use. Local sessions store a copy in this browser profile only when you opt in. You can delete saved sessions at any time. Clearing browser data can remove them. The hosting service receives requests for the app, fonts, and OCR assets.</p><Button onClick={openSessions}>Local sessions</Button></div>
      </section>
    </main>
    <footer><div className="shell footer-inner"><Brand /><a href="#privacy">Privacy</a><a href="#tools">PDF tools</a>{github && <a href={github}>GitHub</a>}<span>© {year} PDF Studio</span></div></footer>
  </div>;
}

