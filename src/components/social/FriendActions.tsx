'use client';
import { useState } from 'react';
import Icon from '@/components/ui/Icon';
import Menu from '@/components/ui/Menu';
import { createClient } from '@/lib/supabase/client';
import { friendAction } from '@/lib/supabase/friends';
import type { FriendStatus } from '@/lib/social/friends';

export default function FriendActions({id,status,onChange,menu=false}:{id:string;status:FriendStatus;onChange:()=>void;menu?:boolean}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function act(action:string) {
    if ((action==='block'||action==='unfriend') && !window.confirm(action==='block'?'Block this person? You will no longer see each other, and your friendship will be removed.':'Remove this friend?')) return;
    setBusy(true); setError('');
    try { await friendAction(createClient(),id,action); onChange(); }
    catch(e) { setError(e instanceof Error?e.message:'Could not save.'); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    {status==='none' && <button disabled={busy} className="btn btn-primary btn-md" onClick={()=>act('request')}>Add friend</button>}
    {status==='requested' && <button disabled={busy} className="btn btn-secondary btn-md" onClick={()=>act('cancel')} >Cancel request</button>}
    {status==='friends' && !menu && <Menu label="Friend options" className="btn btn-quiet btn-icon" items={[{label:'Remove friend',danger:true,disabled:busy,onSelect:()=>void act('unfriend')}]}><Icon name="more"/></Menu>}
    {status==='incoming' && <><button disabled={busy} className="btn btn-primary btn-md" onClick={()=>act('accept')}>Accept</button><button disabled={busy} className="btn btn-secondary btn-md" onClick={()=>act('decline')}>Decline</button></>}
    {menu && status!=='blocked' && <Menu label="More options" className="btn btn-secondary btn-icon h-10!" items={[...(status==='friends'?[{label:'Remove friend',danger:true,onSelect:()=>void act('unfriend')}]:[]),{label:'Block',danger:true,onSelect:()=>void act('block')}]}><Icon name="more"/></Menu>}
    {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
  </div>;
}
