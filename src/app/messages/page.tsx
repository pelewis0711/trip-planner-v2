'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useInbox } from '@/components/social/useInbox';
import Avatar from '@/components/social/Avatar';
import { chatTitle,messagePreview,messageTime,type ChatSummary } from '@/lib/social/messaging';
import { inputClass } from '@/components/social/controls';
import Icon from '@/components/ui/Icon';
import { ListSkeleton } from '@/components/ui/PageSkeleton';
import RequestActions from '@/components/social/RequestActions';
export default function MessagesPage(){
 const {chats,error,loaded}=useInbox();const [requests,setRequests]=useState(false);const [query,setQuery]=useState('');const count=chats.filter(c=>!c.accepted).length;
 const shown=chats.filter(c=>c.accepted!==requests&&`${chatTitle(c)} ${c.group_name??''}`.toLowerCase().includes(query.toLowerCase()));
 const groups=Array.from(new Set(shown.map(c=>c.group_id).filter((id):id is string=>!!id)));
 return <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6"><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="font-heading text-2xl font-semibold">Messages</h1><Link href="/groups" className="btn btn-secondary btn-md">Groups and weekends</Link></div>{chats.length>5&&<input type="search" className={inputClass} aria-label="Search messages" placeholder="Search" value={query} onChange={e=>setQuery(e.target.value)}/>}{(count>0||requests)&&<div className="segmented" role="group" aria-label="Inbox"><button aria-pressed={!requests} onClick={()=>setRequests(false)}>Inbox</button><button aria-pressed={requests} onClick={()=>setRequests(true)}>Requests ({count})</button></div>}
 {requests&&<p className="text-sm text-muted">They won&apos;t know you&apos;ve read it unless you accept.</p>}
 {error&&<p role="alert" className="text-danger">{error}</p>}{!loaded&&<ListSkeleton/>}{loaded&&!shown.length&&!error&&<p className="text-sm text-muted">{requests?'No requests.':query?'Nothing matches.':'No conversations yet. Message someone from Friends, or start a group.'}</p>}
 {groups.map(id=>{const rows=shown.filter(c=>c.group_id===id);const unread=rows.reduce((n,c)=>n+c.unread_count,0);return <details key={id} className="disclosure rounded-card border border-border bg-surface p-4" open={query?true:undefined}><summary className="min-h-11"><span className="font-semibold">{rows[0].group_name??'Group'}</span>{unread>0&&<span className="text-sm text-primary">{unread} unread</span>}<Icon name="chevronDown" className="ml-auto text-muted"/></summary><Link href={`/groups/${id}`} className="btn btn-ghost btn-sm -ml-3">Group details</Link><div className="divide-y divide-border">{rows.map(c=><ChatRow key={c.id} chat={c} nested/>)}</div></details>;})}
 {shown.filter(c=>!c.group_id).map(c=><ChatRow key={c.id} chat={c}/>)}
 </div>;
}
function ChatRow({chat:c,nested=false}:{chat:ChatSummary;nested?:boolean}){return <article className={nested?'py-2':'rounded-card border border-border bg-surface p-4 hover:border-primary'}><Link href={`/messages/${c.id}`} className="flex min-h-11 items-center gap-3"><Avatar path={c.person?.avatar_path} name={chatTitle(c)} size={nested?36:48}/><div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><h2 className="truncate font-semibold">{chatTitle(c)}</h2><time className="shrink-0 text-xs text-muted">{c.last_message_at?messageTime(c.last_message_at):''}</time></div><p className="truncate text-sm text-muted">{messagePreview(c)}</p></div>{c.unread_count>0&&<span className="h-2.5 w-2.5 rounded-full bg-primary" aria-label="Unread messages"/>}</Link>{!c.accepted&&<RequestActions id={c.id}/>}</article>;}
