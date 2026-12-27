'use client';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';
import { useInbox } from './useInbox';
export default function MessageBadge(){const {chats}=useInbox();const count=chats.reduce((n,c)=>n+Number(c.unread_count),0);return <Link href="/messages" aria-label={`Messages${count?`, ${count} unread`:''}`} className="btn btn-quiet btn-icon relative pointer-coarse:w-10"><Icon name="message" size={20}/>{count>0&&<span className="absolute top-0 right-0 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-semibold text-white">{count>99?'99+':count}</span>}</Link>;}
