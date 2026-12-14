import { useState, type FormEvent } from "react";
import { Archive, Pencil, X } from "lucide-react";
import type { CrmTag } from "../../dashboard/crm/api";
import { CRMColorPicker, CRM_COLOR_PALETTE } from "./CRMColorPicker";
import { crmTagStyle } from "../../dashboard/crm/tag-color";

const input = "min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#00a83e]";
const quietButton = "inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#00a83e] disabled:opacity-50";

type Props = {
  tags: CrmTag[];
  canManage: boolean;
  busy: boolean;
  showHeader?: boolean;
  onCreate: (name: string, color: string | null, emoji: string | null) => Promise<boolean>;
  onUpdate: (tag: CrmTag, name: string, color: string | null, emoji: string | null) => Promise<boolean>;
  onArchive: (tag: CrmTag) => void;
};

export function CRMTagManager({ tags, canManage, busy, showHeader = true, onCreate, onUpdate, onArchive }: Props) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(CRM_COLOR_PALETTE[0][1]);
  const [emoji, setEmoji] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<string>(CRM_COLOR_PALETTE[0][1]);
  const [editEmoji, setEditEmoji] = useState("");
  const [error, setError] = useState("");

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = name.trim().replace(/\s+/g, " ");
    if (!canManage || !normalized || creating || busy) return;
    setCreating(true); setError("");
    try { if (await onCreate(normalized, color, emoji.trim() || null)) { setName(""); setEmoji(""); } }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível criar a tag."); }
    finally { setCreating(false); }
  };

  const saveEdit = async (event: FormEvent<HTMLFormElement>, tag: CrmTag) => {
    event.preventDefault();
    const normalized = editName.trim().replace(/\s+/g, " ");
    if (!normalized || busy) return;
    setError("");
    try { if (await onUpdate(tag, normalized, editColor, editEmoji.trim() || null)) setEditingId(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível atualizar a tag."); }
  };

  return <div className="flex min-h-0 flex-col gap-4">
    {showHeader && <header className="shrink-0">
      <h3 className="text-sm font-bold text-slate-800">Gerenciar tags</h3>
      <p className="mt-0.5 text-xs text-slate-500">Organize os marcadores dos seus negócios</p>
    </header>}
    {canManage ? <form onSubmit={(event) => void create(event)} className="grid shrink-0 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Nome da tag<input aria-label="Nome da tag" maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} className={input + " mt-1"} placeholder="Ex.: Safra 2027" /></label>
      <label className="text-xs font-semibold text-slate-600">Emoji (opcional)<input aria-label="Emoji da tag" maxLength={32} value={emoji} onChange={(event) => setEmoji(event.target.value)} className={input + " mt-1"} placeholder="Ex.: 🔥" /></label>
      <fieldset className="min-w-0"><legend className="mb-1 text-xs font-semibold text-slate-600">Cor</legend><CRMColorPicker value={color} onChange={setColor} label="Cor da nova tag" disabled={busy || creating} /></fieldset>
      <div className="flex min-w-0 items-center justify-end gap-2 sm:items-end"><span className="max-w-36 truncate rounded-full border px-2.5 py-1 text-xs font-semibold" style={crmTagStyle(color)}>{emoji.trim() || "🏷️"} {name.trim() || "Prévia da tag"}</span><button type="submit" className="min-h-9 shrink-0 rounded-lg bg-[#00a83e] px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50" disabled={busy || creating || !name.trim()}>{creating ? "Criando…" : "Criar tag"}</button></div>
    </form> : <p className="text-xs text-slate-500">A gestão de tags está disponível para OWNER.</p>}
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    <section className="min-h-0 border-t border-slate-100 pt-3">
      <h4 className="mb-2 text-xs font-semibold text-slate-600">Tags da organização</h4>
      <div className="max-h-[min(52vh,520px)] overflow-y-auto rounded-xl border border-slate-200" aria-label="Tags da organização">
        {tags.map((tag) => editingId === tag.id ? <form key={tag.id} onSubmit={(event) => void saveEdit(event, tag)} className="grid gap-2 border-b border-slate-100 p-2.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <div className="flex min-w-0 flex-wrap gap-2"><input aria-label={`Editar nome da tag ${tag.name}`} maxLength={80} required value={editName} onChange={(event) => setEditName(event.target.value)} className={input + " min-w-32 flex-1"} /><input aria-label={`Emoji da tag ${tag.name}`} maxLength={32} value={editEmoji} onChange={(event) => setEditEmoji(event.target.value)} className={input + " w-24"} placeholder="🏷️" /><CRMColorPicker value={editColor} onChange={setEditColor} label={`Cor da tag ${tag.name}`} disabled={busy} /><span className="max-w-36 truncate self-center rounded-full border px-2.5 py-1 text-xs font-semibold" style={crmTagStyle(editColor)}>{editEmoji.trim() || "🏷️"} {editName.trim() || "Prévia da tag"}</span></div>
          <button className="min-h-9 rounded-lg bg-[#00a83e] px-3 text-xs font-semibold text-white disabled:opacity-50" disabled={busy}>Salvar</button><button type="button" className={quietButton} aria-label="Cancelar edição da tag" disabled={busy} onClick={() => setEditingId(null)}><X size={15} /></button>
        </form> : <div key={tag.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-slate-100 px-2.5 py-1.5 last:border-b-0">
          <span className="inline-flex min-w-0 max-w-[75%] items-center rounded-full border px-2.5 py-1 text-xs font-semibold" style={crmTagStyle(tag.color)}><span className="truncate">{tag.emoji || "🏷️"} {tag.name}</span></span>
          {canManage && <div className="flex shrink-0 items-center"><button type="button" className={quietButton} aria-label={`Editar tag ${tag.name}`} disabled={busy} onClick={() => { setEditingId(tag.id); setEditName(tag.name); setEditEmoji(tag.emoji ?? ""); setEditColor(tag.color ?? CRM_COLOR_PALETTE[0][1]); }}><Pencil size={15} /></button><button type="button" className={quietButton} aria-label={`Arquivar tag ${tag.name}`} disabled={busy} onClick={() => onArchive(tag)}><Archive size={15} /></button></div>}
        </div>)}
        {tags.length === 0 && <p className="px-3 py-8 text-center text-sm text-slate-500">Nenhuma tag cadastrada nesta organização.</p>}
      </div>
    </section>
  </div>;
}
