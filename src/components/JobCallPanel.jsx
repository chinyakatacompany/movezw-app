import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/api/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { createJobAudio } from '@/lib/jobAudio';
import { playIncomingCallRingtone, stopFleetJobRingtone } from '@/lib/sound';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';

export default function JobCallPanel() {
  const { user } = useAuth();
  return user?.id ? <CallPanel key={user.id} userId={user.id} /> : null;
}
function CallPanel({ userId }) {
  const [requestId, setRequestId] = useState(null);
  const [contact, setContact] = useState({ id: null, phone: null });
  useEffect(() => {
    if (!requestId) return;
    let active = true;
    supabase.rpc('fn_get_trip_contact_phone', { p_request_id: requestId }).then(({ data, error }) => {
      if (active) setContact({ id: requestId, phone: !error && data ? data.trim() : null });
    });
    return () => { active = false; };
  }, [requestId]);
  const [call, setCall] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [audioAttempt, setAudioAttempt] = useState(0);
  const [failedAudioId, setFailedAudioId] = useState(null);
  const [muted, setMuted] = useState(false);
  const audio = useRef(null);
  const media = useRef(null);
  const revision = useRef(0);
  const current = useRef(null);
  current.current = call;
  const start = async (id) => {
      if (document.documentElement.dataset.movezwGroupAudio === 'joined') { setMessage('Leave the group call first.'); return; }
      if (current.current) { setMessage('Finish the current call first.'); return; }
      setMessage('');
      setBusy(true);
      try {
        const { data, error } = await supabase.rpc('start_job_call', { p_request: id });
        if (error) throw error;
        revision.current++;
        setCall(data);
      } catch (error) { setMessage(error.message || 'Could not start call.'); }
      finally { setBusy(false); }
    };
  useEffect(() => {
    let alive = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      const before = revision.current;
      try {
        const { data, error } = await supabase.from('job_calls').select('*').in('status', ['ringing', 'connecting']).gt('expires_at', new Date().toISOString()).or(`caller_id.eq.${userId},callee_id.eq.${userId}`).order('created_at', { ascending: false }).limit(1);
        if (!error && alive && before === revision.current) setCall(data?.[0] || null);
      } finally { refreshing = false; }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    const channel = supabase.channel(`calls-${userId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'job_calls' }, refresh).subscribe();
    const choose = event => {
      setContact({ id: null, phone: null });
      setRequestId(event.detail.requestId);
    };
    window.addEventListener('movezw:start-call', choose);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('movezw:start-call', choose); supabase.removeChannel(channel); };
  }, [userId]);
  useEffect(() => {
    if (!call?.expires_at) return;
    const timer = setTimeout(() => setCall(null), Math.max(0, Date.parse(call.expires_at) - Date.now()));
    return () => clearTimeout(timer);
  }, [call?.id, call?.expires_at]);
  const incoming = call?.callee_id === userId;
  const ready = call?.status === 'connecting';
  useEffect(() => {
    if (!ready || !call) return;
    let cancelled = false;
    setMuted(false);
    setFailedAudioId(null);
    setMessage('Connecting audio…');
    void createJobAudio(call, userId, value => { if (!cancelled) setMessage(value); }, audio.current).then(controller => {
      if (cancelled) controller.close(); else media.current = controller;
    }).catch(error => {
      if (!cancelled) {
        setFailedAudioId(call.id);
        setMessage(error.name === 'NotAllowedError'
          ? 'Allow microphone access for MoveZW in your app or browser settings, then tap Retry audio.'
          : error.message || 'Audio setup failed. Tap Retry audio.');
      }
    });
    return () => { cancelled = true; media.current?.close(); media.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call?.id, ready, userId, audioAttempt]);
  useEffect(() => {
    if (!incoming || call?.status !== 'ringing') return;
    const ring = () => {
      navigator.vibrate?.([400, 150, 400, 150, 700]);
      void playIncomingCallRingtone();
    };
    ring();
    const timer = setInterval(ring, 24000);
    return () => { clearInterval(timer); stopFleetJobRingtone(); navigator.vibrate?.(0); };
  }, [incoming, call?.status]);
  const respond = async action => {
    setBusy(true);
    const { error } = await supabase.rpc('respond_job_call', { p_call: call.id, p_action: action });
    setBusy(false);
    if (error) { setMessage(error.message); return; }
    revision.current++;
    if (action === 'accept') setCall(value => value?.id === call.id ? { ...value, status: 'connecting' } : value);
    else { media.current?.close(); media.current = null; setCall(null); setMessage(''); }
  };
  return <>
    <Dialog open={Boolean(requestId) && !call} onOpenChange={open => { if (!open) setRequestId(null); }}>
      <DialogContent className="max-w-sm rounded-2xl">
        <DialogTitle>How would you like to call?</DialogTitle>
        <DialogDescription>{contact.id !== requestId ? 'Loading phone number…' : contact.phone || 'Phone number unavailable.'}</DialogDescription>
        {contact.id === requestId && contact.phone ? <a className="rounded-xl border p-3 text-center"
          href={`tel:${contact.phone.replace(/[^+0-9]/g, '')}`} onClick={() => setRequestId(null)}>Call with phone</a> :
          <button type="button" disabled className="rounded-xl border p-3 opacity-50">Call with phone</button>}
        <button type="button" disabled={busy} className="rounded-xl bg-primary p-3 text-primary-foreground" onClick={() => {
          setRequestId(null);
          void start(requestId);
        }}>Call with MoveZW</button>

      </DialogContent>
    </Dialog>
    <audio ref={audio} autoPlay />
    {!call && message && <div role="alert" className="fixed bottom-24 inset-x-4 z-[80] rounded-xl bg-background border p-4 shadow-lg">{message}<button className="ml-3 underline" onClick={() => setMessage('')}>Dismiss</button></div>}
    <Dialog open={Boolean(call)} onOpenChange={() => { /* Use explicit answer/end buttons. */ }}>
      <DialogContent className="max-w-sm rounded-2xl" onPointerDownOutside={e => e.preventDefault()} onEscapeKeyDown={e => e.preventDefault()}>
        <DialogTitle>{incoming && call?.status === 'ringing' ? 'Incoming MoveZW call' : 'MoveZW audio call'}</DialogTitle>
        <DialogDescription>Private audio for your accepted job. Your telephone number is not shared by this call.</DialogDescription>
        <p role="status">{message || (incoming ? 'Answer to connect your microphone.' : 'Calling…')}</p>
        {ready && failedAudioId === call?.id && <button type="button" className="rounded-xl border p-3" onClick={() => {
          setFailedAudioId(null);
          setAudioAttempt(n => n + 1);
        }}>Retry audio</button>}
        {incoming && call?.status === 'ringing' ? <button disabled={busy} className="rounded-xl bg-green-600 text-white p-3" onClick={() => void respond('accept')}>Answer</button> : <>
          <button className="rounded-xl border p-3" onClick={() => { const next = !muted; media.current?.mute(next); setMuted(next); }}>{muted ? 'Unmute' : 'Mute'}</button>
          <button className="rounded-xl border p-3" onClick={() => void audio.current?.play().catch(() => setMessage('Audio playback is blocked on this device.'))}>Play audio</button>
        </>}
        <button disabled={busy} className="rounded-xl bg-red-600 text-white p-3" onClick={() => void respond(incoming && call?.status === 'ringing' ? 'decline' : 'end')}>{incoming && call?.status === 'ringing' ? 'Decline' : 'End call'}</button>
      </DialogContent>
    </Dialog>
  </>;
}
