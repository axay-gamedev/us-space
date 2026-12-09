import { useCallback, useEffect, useRef, useState } from 'react'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import './App.css'

const MEDIA_BUCKET = 'room-media'
const MAX_FILE_BYTES = 25 * 1024 * 1024
const navItems = [
  { id: 'today', label: 'Today', icon: '⌂' },
  { id: 'chat', label: 'Our chat', icon: '◌' },
  { id: 'calendar', label: 'Calendar', icon: '▦' },
  { id: 'memories', label: 'Memories', icon: '♡' },
  { id: 'letters', label: 'Letters', icon: '✉' },
]

function makeInviteCode() {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

function formatDate(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return ''
  return new Intl.DateTimeFormat(undefined, options).format(new Date(value))
}

function initials(name = '?') {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?'
}

function App() {
  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured)
  const [bootLoading, setBootLoading] = useState(false)
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [room, setRoom] = useState(null)
  const [members, setMembers] = useState([])
  const [active, setActive] = useState('today')
  const [messages, setMessages] = useState([])
  const [events, setEvents] = useState([])
  const [entries, setEntries] = useState([])
  const [memories, setMemories] = useState([])
  const [onlineUsers, setOnlineUsers] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showRoomSettings, setShowRoomSettings] = useState(false)
  const [pendingInvite, setPendingInvite] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)

  const [authMode, setAuthMode] = useState('signin')
  const [authName, setAuthName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)

  const [roomName, setRoomName] = useState('our little universe')
  const [displayName, setDisplayName] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [roomBusy, setRoomBusy] = useState(false)

  const [messageText, setMessageText] = useState('')
  const [noteText, setNoteText] = useState('')
  const [letterText, setLetterText] = useState('')
  const [letterUnlock, setLetterUnlock] = useState('')
  const [eventTitle, setEventTitle] = useState('')
  const [eventDate, setEventDate] = useState(new Date().toISOString().slice(0, 10))
  const [eventDescription, setEventDescription] = useState('')
  const [memoryCaption, setMemoryCaption] = useState('')
  const [calendarOffset, setCalendarOffset] = useState(0)
  const [busyAction, setBusyAction] = useState('')
  const [recording, setRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [clockNow, setClockNow] = useState(() => new Date())

  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const chunksRef = useRef([])
  const recordingStartRef = useRef(0)
  const chatEndRef = useRef(null)
  const photoInputRef = useRef(null)

  const currentDate = new Date()
  const calendarDate = new Date(currentDate.getFullYear(), currentDate.getMonth() + calendarOffset, 1)
  const firstCalendarWeekday = calendarDate.getDay()
  const daysInCalendarMonth = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 0).getDate()
  const calendarDays = [...Array(firstCalendarWeekday).fill(null), ...Array.from({ length: daysInCalendarMonth }, (_, i) => i + 1)]
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(calendarDate)
  const otherMember = members.find(member => member.id !== user?.id)
  const myName = profile?.display_name || user?.user_metadata?.display_name || 'You'
  const otherName = otherMember?.display_name || 'Your person'

  const clearFeedback = () => {
    setError('')
    setNotice('')
  }

  const refreshRoomData = useCallback(async (roomId) => {
    if (!supabase || !roomId) return
    const [messageResult, reactionResult, eventResult, entryResult, memoryResult, memberResult] = await Promise.all([
      supabase.from('messages').select('*').eq('room_id', roomId).order('created_at', { ascending: true }).limit(300),
      supabase.from('message_reactions').select('*').eq('room_id', roomId),
      supabase.from('calendar_events').select('*').eq('room_id', roomId).order('event_date', { ascending: true }),
      supabase.from('journal_entries').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(200),
      supabase.from('memories').select('*').eq('room_id', roomId).order('created_at', { ascending: false }).limit(100),
      supabase.from('room_members').select('user_id, role, joined_at').eq('room_id', roomId),
    ])

    const firstError = [messageResult, reactionResult, eventResult, entryResult, memoryResult, memberResult].find(result => result.error)?.error
    if (firstError) throw firstError

    const memberIds = (memberResult.data || []).map(member => member.user_id)
    const { data: profileRows, error: profileError } = await supabase.from('profiles').select('id, display_name').in('id', memberIds)
    if (profileError) throw profileError
    const nameById = Object.fromEntries((profileRows || []).map(row => [row.id, row.display_name]))
    setMembers((memberResult.data || []).map(member => ({
      id: member.user_id,
      role: member.role,
      joined_at: member.joined_at,
      display_name: nameById[member.user_id] || 'Someone',
    })))

    const reactionsByMessage = {}
    for (const reaction of reactionResult.data || []) {
      reactionsByMessage[reaction.message_id] ||= []
      reactionsByMessage[reaction.message_id].push(reaction)
    }
    const messageRows = messageResult.data || []
    const memoryRows = memoryResult.data || []
    const mediaPaths = [
      ...messageRows.filter(row => row.media_path).map(row => row.media_path),
      ...memoryRows.map(row => row.media_path),
    ]
    const signedUrls = {}
    await Promise.all(mediaPaths.map(async path => {
      const { data } = await supabase.storage.from(MEDIA_BUCKET).createSignedUrl(path, 60 * 60)
      if (data?.signedUrl) signedUrls[path] = data.signedUrl
    }))

    setMessages(messageRows.map(row => ({
      ...row,
      sender_name: nameById[row.sender_id] || 'Someone',
      media_url: row.media_path ? signedUrls[row.media_path] : null,
      reactions: reactionsByMessage[row.id] || [],
    })))
    setEvents(eventResult.data || [])
    setEntries(entryResult.data || [])
    setMemories(memoryRows.map(row => ({
      ...row,
      author_name: nameById[row.author_id] || 'Someone',
      media_url: signedUrls[row.media_path] || null,
    })))
  }, [])

  const loadRoom = useCallback(async (currentUser) => {
    if (!supabase || !currentUser) return
    setBootLoading(true)
    try {
      const { data: membership, error: membershipError } = await supabase
        .from('room_members')
        .select('room_id, role')
        .eq('user_id', currentUser.id)
        .maybeSingle()
      if (membershipError) throw membershipError
      if (!membership) {
        setRoom(null)
        setMembers([])
        setMessages([])
        setEvents([])
        setEntries([])
        setMemories([])
        return
      }
      const { data: roomRow, error: roomError } = await supabase
        .from('rooms')
        .select('*')
        .eq('id', membership.room_id)
        .single()
      if (roomError) throw roomError
      setRoom({ ...roomRow, role: membership.role })
      const { data: ownProfile } = await supabase.from('profiles').select('id, display_name').eq('id', currentUser.id).maybeSingle()
      setProfile(ownProfile || { id: currentUser.id, display_name: currentUser.user_metadata?.display_name || 'You' })
      await refreshRoomData(roomRow.id)
    } catch (loadError) {
      setError(loadError.message || 'Could not load your private space.')
    } finally {
      setBootLoading(false)
    }
  }, [refreshRoomData])

  useEffect(() => {
    if (!supabase) return
    let alive = true
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!alive) return
      if (sessionError) setError(sessionError.message)
      const nextUser = data.session?.user || null
      setSession(data.session)
      setUser(nextUser)
      setDisplayName(nextUser?.user_metadata?.display_name || '')
      setBootLoading(Boolean(nextUser))
      if (nextUser) loadRoom(nextUser)
      setAuthLoading(false)
    })
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      const nextUser = nextSession?.user || null
      setSession(nextSession)
      setUser(nextUser)
      setDisplayName(nextUser?.user_metadata?.display_name || '')
      setBootLoading(Boolean(nextUser))
      if (nextUser && event !== 'INITIAL_SESSION') window.setTimeout(() => loadRoom(nextUser), 0)
      if (!nextUser) {
        setRoom(null)
        setProfile(null)
        setMembers([])
        setMessages([])
        setEvents([])
        setEntries([])
        setMemories([])
      }
    })
    return () => {
      alive = false
      authListener.subscription.unsubscribe()
    }
  }, [loadRoom])

  useEffect(() => {
    if (!supabase || !room?.id || !user?.id) return
    const channel = supabase.channel('private-room:' + room.id, {
      config: { private: true, presence: { key: user.id } },
    })
    const refresh = () => refreshRoomData(room.id).catch(err => setError(err.message))
    const unlockTimer = window.setInterval(refresh, 30_000)
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: 'room_id=eq.' + room.id }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions', filter: 'room_id=eq.' + room.id }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events', filter: 'room_id=eq.' + room.id }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'journal_entries', filter: 'room_id=eq.' + room.id }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memories', filter: 'room_id=eq.' + room.id }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members', filter: 'room_id=eq.' + room.id }, refresh)
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState()
        setOnlineUsers(Object.values(state).flat().map(item => item.user_id).filter(Boolean))
      })
      .subscribe(async status => {
        if (status === 'SUBSCRIBED') {
          await channel.track({ user_id: user.id, online_at: new Date().toISOString() })
        }
      })
    return () => {
      window.clearInterval(unlockTimer)
      supabase.removeChannel(channel)
      setOnlineUsers([])
    }
  }, [room?.id, user?.id, refreshRoomData])

  useEffect(() => {
    if (active === 'chat') chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, active])

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClockNow(new Date()), 30_000)
    return () => window.clearInterval(clockTimer)
  }, [])

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => setRecordingSeconds(Math.floor((Date.now() - recordingStartRef.current) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [recording])

  const handleAuth = async event => {
    event.preventDefault()
    clearFeedback()
    if (!authEmail.trim() || authPassword.length < 8) {
      setError('Enter a valid email and a password with at least 8 characters.')
      return
    }
    setAuthBusy(true)
    try {
      if (authMode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: { data: { display_name: authName.trim() || 'Someone' } },
        })
        if (signUpError) throw signUpError
        if (!data.session) setNotice('Check your email to confirm your account, then come back and sign in.')
        else setNotice('Account created. Welcome to us-space.')
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        })
        if (signInError) throw signInError
      }
    } catch (authError) {
      setError(authError.message || 'Authentication failed.')
    } finally {
      setAuthBusy(false)
    }
  }

  const handleSignOut = async () => {
    clearFeedback()
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) setError(signOutError.message)
  }

  const createRoom = async event => {
    event.preventDefault()
    clearFeedback()
    if (!displayName.trim()) { setError('Add the name your person knows you by.'); return }
    setRoomBusy(true)
    const code = makeInviteCode()
    try {
      const { error: createError } = await supabase.rpc('create_private_room', {
        p_room_name: roomName.trim() || 'our little universe',
        p_display_name: displayName.trim(),
        p_invite_code: code,
      })
      if (createError) throw createError
      setPendingInvite(code)
      setNotice('Your private space is ready. Send the invite code to your person.')
      await loadRoom(user)
    } catch (createError) {
      setError(createError.message || 'Could not create the room.')
    } finally {
      setRoomBusy(false)
    }
  }

  const joinRoom = async event => {
    event.preventDefault()
    clearFeedback()
    if (!displayName.trim()) { setError('Add your display name first.'); return }
    if (joinCode.trim().length < 16) { setError('That invite code looks too short. Paste the full code.'); return }
    setRoomBusy(true)
    try {
      const { error: joinError } = await supabase.rpc('join_private_room', {
        p_invite_code: joinCode.trim(),
        p_display_name: displayName.trim(),
      })
      if (joinError) throw joinError
      setJoinCode('')
      setNotice('You joined the space. Make it yours.')
      await loadRoom(user)
    } catch (joinError) {
      setError(joinError.message || 'Could not join this room.')
    } finally {
      setRoomBusy(false)
    }
  }

  const createInvite = async () => {
    if (!room) return
    clearFeedback()
    setInviteBusy(true)
    const code = makeInviteCode()
    try {
      const { error: inviteError } = await supabase.rpc('create_room_invite', {
        p_room_id: room.id,
        p_invite_code: code,
      })
      if (inviteError) throw inviteError
      setPendingInvite(code)
      setNotice('New invite created. It expires in seven days and can be used once.')
    } catch (inviteError) {
      setError(inviteError.message || 'Could not create an invite.')
    } finally {
      setInviteBusy(false)
    }
  }

  const leaveRoom = async () => {
    if (!room || !window.confirm('Leave this private space? You will lose access to its shared content until invited again.')) return
    clearFeedback()
    const { error: leaveError } = await supabase.rpc('leave_private_room', { p_room_id: room.id })
    if (leaveError) { setError(leaveError.message); return }
    setShowRoomSettings(false)
    setPendingInvite('')
    await loadRoom(user)
    setNotice('You left the space.')
  }

  const insertJournalEntry = async (kind, body, unlockAt = null) => {
    const { error: insertError } = await supabase.from('journal_entries').insert({
      room_id: room.id,
      author_id: user.id,
      entry_type: kind,
      body,
      unlock_at: unlockAt,
    })
    if (insertError) throw insertError
  }

  const sendMessage = async event => {
    event.preventDefault()
    if (!messageText.trim() || !room) return
    setBusyAction('message')
    clearFeedback()
    try {
      const { error: sendError } = await supabase.from('messages').insert({
        room_id: room.id,
        sender_id: user.id,
        kind: 'text',
        body: messageText.trim(),
      })
      if (sendError) throw sendError
      setMessageText('')
    } catch (sendError) {
      setError(sendError.message || 'Message could not be sent.')
    } finally {
      setBusyAction('')
    }
  }

  const sendNote = async event => {
    event.preventDefault()
    if (!noteText.trim()) return
    setBusyAction('note')
    clearFeedback()
    try {
      await insertJournalEntry('note', noteText.trim())
      setNoteText('')
      setNotice('Your little note has been saved.')
    } catch (noteError) {
      setError(noteError.message || 'Note could not be saved.')
    } finally {
      setBusyAction('')
    }
  }

  const sendLetter = async event => {
    event.preventDefault()
    if (!letterText.trim()) return
    setBusyAction('letter')
    clearFeedback()
    try {
      const unlockAt = letterUnlock ? new Date(letterUnlock).toISOString() : null
      await insertJournalEntry('letter', letterText.trim(), unlockAt)
      setLetterText('')
      setLetterUnlock('')
      setNotice(unlockAt ? 'Your letter is sealed until its date.' : 'Your letter is in your shared letters.')
    } catch (letterError) {
      setError(letterError.message || 'Letter could not be saved.')
    } finally {
      setBusyAction('')
    }
  }

  const sendEvent = async event => {
    event.preventDefault()
    if (!eventTitle.trim() || !eventDate) return
    setBusyAction('event')
    clearFeedback()
    try {
      const { error: eventError } = await supabase.from('calendar_events').insert({
        room_id: room.id,
        title: eventTitle.trim(),
        description: eventDescription.trim(),
        event_date: eventDate,
        created_by: user.id,
      })
      if (eventError) throw eventError
      setEventTitle('')
      setEventDescription('')
      setNotice('Added to your shared calendar.')
    } catch (eventError) {
      setError(eventError.message || 'Could not add the date.')
    } finally {
      setBusyAction('')
    }
  }

  const uploadObject = async file => {
    if (!file) throw new Error('Choose a file first.')
    if (file.size > MAX_FILE_BYTES) throw new Error('Files must be 25 MB or smaller.')
    const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
    const path = `${room.id}/${user.id}/${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, {
      contentType: (file.type || 'application/octet-stream').split(';')[0],
      upsert: false,
    })
    if (uploadError) throw uploadError
    return path
  }

  const uploadMemory = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) { setError('Choose an image file.'); return }
    setBusyAction('memory')
    clearFeedback()
    try {
      const path = await uploadObject(file)
      const { error: memoryError } = await supabase.from('memories').insert({
        room_id: room.id,
        author_id: user.id,
        caption: memoryCaption.trim(),
        media_path: path,
      })
      if (memoryError) throw memoryError
      setMemoryCaption('')
      setNotice('A new memory has been added.')
    } catch (memoryError) {
      setError(memoryError.message || 'Photo could not be uploaded.')
    } finally {
      setBusyAction('')
    }
  }

  const startVoiceRecording = async () => {
    clearFeedback()
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      chunksRef.current = []
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported?.(type))
      const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream)
      recorder.ondataavailable = event => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        stream.getTracks().forEach(track => track.stop())
        streamRef.current = null
        setRecording(false)
        const duration = Math.max(1, Math.round((Date.now() - recordingStartRef.current) / 1000))
        if (duration > 3600) { setError('Voice notes are limited to one hour.'); return }
        if (blob.size > MAX_FILE_BYTES) { setError('This recording is larger than 25 MB.'); return }
        setBusyAction('voice')
        try {
          const extension = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
          const file = new File([blob], `voice-note.${extension}`, { type: blob.type })
          const path = await uploadObject(file)
          const { error: voiceError } = await supabase.from('messages').insert({
            room_id: room.id,
            sender_id: user.id,
            kind: 'audio',
            body: '',
            media_path: path,
            duration_seconds: duration,
          })
          if (voiceError) throw voiceError
          setNotice('Your voice note has been sent.')
        } catch (voiceError) {
          setError(voiceError.message || 'Voice note could not be sent.')
        } finally {
          setBusyAction('')
        }
      }
      recorderRef.current = recorder
      recordingStartRef.current = Date.now()
      setRecordingSeconds(0)
      recorder.start()
      setRecording(true)
    } catch (recordError) {
      setError(recordError.message || 'Microphone permission was not granted.')
    }
  }

  const stopVoiceRecording = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  const toggleReaction = async message => {
    const mine = message.reactions.find(reaction => reaction.user_id === user.id)
    try {
      if (mine) {
        const { error: reactionError } = await supabase.from('message_reactions').delete().eq('id', mine.id)
        if (reactionError) throw reactionError
      } else {
        const { error: reactionError } = await supabase.from('message_reactions').insert({
          room_id: room.id,
          message_id: message.id,
          user_id: user.id,
          emoji: '♥',
        })
        if (reactionError) throw reactionError
      }
    } catch (reactionError) {
      setError(reactionError.message || 'Reaction could not be saved.')
    }
  }

  const deleteEvent = async eventId => {
    if (!window.confirm('Remove this calendar date for both of you?')) return
    const { error: deleteError } = await supabase.from('calendar_events').delete().eq('id', eventId)
    if (deleteError) setError(deleteError.message)
  }

  const deleteMemory = async memory => {
    if (!window.confirm('Delete this memory for both of you?')) return
    try {
      const { error: deleteError } = await supabase.from('memories').delete().eq('id', memory.id)
      if (deleteError) throw deleteError
      await supabase.storage.from(MEDIA_BUCKET).remove([memory.media_path])
    } catch (deleteError) {
      setError(deleteError.message || 'Could not delete memory.')
    }
  }

  const copyInvite = async () => {
    if (!pendingInvite) return
    try {
      await navigator.clipboard.writeText(pendingInvite)
      setNotice('Invite code copied. It can be used once within seven days.')
    } catch {
      setError('Clipboard access failed. Select and copy the invite code manually.')
    }
  }

  const renderAuth = () => (
    <main className="auth-screen">
      <div className="auth-decoration"><span>✧</span><i/><b>✳</b></div>
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark">u.</span><span>us-space</span></div>
        <div className="eyebrow">A LITTLE PLACE FOR TWO</div>
        <h1>{authMode === 'signup' ? 'Make room for us.' : 'Come back to us.'}</h1>
        <p className="muted">A private corner for the notes, days, voices and memories you share.</p>
        <form onSubmit={handleAuth} className="stack-form">
          {authMode === 'signup' && <label>Your name<input value={authName} onChange={e => setAuthName(e.target.value)} autoComplete="name" placeholder="What should we call you?" required/></label>}
          <label>Email address<input value={authEmail} onChange={e => setAuthEmail(e.target.value)} type="email" autoComplete="email" placeholder="you@example.com" required/></label>
          <label>Password<input value={authPassword} onChange={e => setAuthPassword(e.target.value)} type="password" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} placeholder="At least 8 characters" minLength={8} required/></label>
          <button className="primary-button wide-button" disabled={authBusy}>{authBusy ? 'One moment…' : authMode === 'signup' ? 'Create your account ↗' : 'Sign in ↗'}</button>
        </form>
        <p className="auth-switch">{authMode === 'signup' ? 'Already have an account?' : 'New to this little space?'} <button onClick={() => { clearFeedback(); setAuthMode(authMode === 'signup' ? 'signin' : 'signup') }}>{authMode === 'signup' ? 'Sign in' : 'Create account'}</button></p>
        <Feedback error={error} notice={notice}/>
        <p className="auth-foot">Your room is invite-only. Only two accounts can belong to it.</p>
      </section>
    </main>
  )

  if (!isSupabaseConfigured) {
    return <main className="setup-screen"><div className="setup-card"><div className="auth-brand"><span className="brand-mark">u.</span><span>us-space</span></div><div className="eyebrow">ONE LAST CONNECTION</div><h1>Connect your private space.</h1><p>Add your Supabase project URL and anon/publishable key to the environment, then run the database migration. Setup instructions are in the README.</p><pre>VITE_SUPABASE_URL=https://your-project.supabase.co{ '\n' }VITE_SUPABASE_ANON_KEY=your-publishable-key</pre><a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Open Supabase dashboard ↗</a></div></main>
  }
  if (authLoading) return <div className="loading-screen"><span className="brand-mark">u.</span><p>Finding your space…</p></div>
  if (!session || !user) return renderAuth()
  if (bootLoading) return <div className="loading-screen"><span className="brand-mark">u.</span><p>Opening your little universe…</p></div>

  if (!room) {
    return (
      <main className="room-gate">
        <div className="room-gate-card">
          <div className="auth-brand"><span className="brand-mark">u.</span><span>us-space</span></div>
          <div className="eyebrow">JUST THE TWO OF YOU</div>
          <h1>Every little world<br/><em>starts somewhere.</em></h1>
          <p className="muted">Create your private space and invite one person, or join a space they've already made.</p>
          <label>Your name<input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="What should they call you?"/></label>
          <div className="gate-columns">
            <form className="gate-panel" onSubmit={createRoom}>
              <span className="panel-icon">✧</span><h2>Create a space</h2><p>Start a new room and get a one-time invite code for your person.</p>
              <label>Room name<input value={roomName} onChange={e => setRoomName(e.target.value)} placeholder="our little universe"/></label>
              <button className="primary-button wide-button" disabled={roomBusy || !displayName.trim()}>Create our space ↗</button>
            </form>
            <form className="gate-panel" onSubmit={joinRoom}>
              <span className="panel-icon">♡</span><h2>Join their space</h2><p>Paste the invite code they sent you. It expires after seven days.</p>
              <label>Invite code<input value={joinCode} onChange={e => setJoinCode(e.target.value)} placeholder="Paste the full invite code"/></label>
              <button className="secondary-button wide-button" disabled={roomBusy || !displayName.trim() || joinCode.trim().length < 16}>Join their space ↗</button>
            </form>
          </div>
          <Feedback error={error} notice={notice}/>
          <button className="subtle-button signout-gate" onClick={handleSignOut}>Sign out</button>
        </div>
      </main>
    )
  }

  const visibleLetters = entries.filter(entry => entry.entry_type === 'letter')
  const visibleNotes = entries.filter(entry => entry.entry_type === 'note')
  const eventsInMonth = events.filter(item => {
    const day = new Date(item.event_date + 'T12:00:00')
    return day.getFullYear() === calendarDate.getFullYear() && day.getMonth() === calendarDate.getMonth()
  })

  return (
    <main className="app-shell">
      <aside className="side-rail">
        <button className="brand" onClick={() => setActive('today')}><span className="brand-mark">u.</span><span>us-space</span></button>
        <div className="rail-label">YOUR SPACE</div>
        <nav className="side-nav">
          {navItems.map(item => <button key={item.id} className={active === item.id ? 'nav-item active' : 'nav-item'} onClick={() => setActive(item.id)}><span className="nav-icon">{item.icon}</span><span>{item.label}</span></button>)}
        </nav>
        <div className="rail-room">
          <div className="people-stack"><span className="avatar avatar-you">{initials(myName)}</span><span className="avatar avatar-them">{otherMember ? initials(otherName) : '·'}</span></div>
          <div className="rail-room-copy"><strong>{room.name}</strong><small>{otherMember ? (onlineUsers.includes(otherMember.id) ? 'Your person is here now' : 'Just the two of you') : 'Waiting for your person'}</small></div>
          <button className="tiny-icon" onClick={() => setShowRoomSettings(true)} aria-label="Room settings">···</button>
        </div>
        <button className="signout-button" onClick={handleSignOut}>↗ Sign out</button>
      </aside>

      <section className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark">u.</span> us-space</div>
          <div className="top-date"><span className="live-dot"/> YOUR LITTLE UNIVERSE <span className="top-separator">/</span> {new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(clockNow).toUpperCase()} · {clockNow.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</div>
          <button className="profile-button" onClick={() => setShowRoomSettings(true)}><span className="avatar avatar-you">{initials(myName)}</span><span className="avatar avatar-them">{otherMember ? initials(otherName) : '·'}</span><span className="profile-label">{otherMember ? (onlineUsers.includes(otherMember.id) ? 'Together now' : 'Our room') : 'Invite them'}</span></button>
        </header>

        <div className="page-content">
          <Feedback error={error} notice={notice}/>
          {active === 'today' && <section>
            <div className="welcome-row"><div><div className="eyebrow">{new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(currentDate).toUpperCase()} <span>✳</span></div><h1>A space for <em>us.</em></h1><p className="subheading">A little place to leave pieces of your day.</p></div><div className="moon-art"><div className="moon"/><span className="spark s1">✧</span><span className="spark s2">·</span><span className="spark s3">✦</span></div></div>
            <section className="stats-grid">
              <div className="stat-card days-card"><div className="stat-top"><span>Our little universe</span><span>✧</span></div><div className="stat-number">{String(members.length).padStart(2, '0')}<small> people</small></div><div className="stat-foot"><span className="heart-pulse">♥</span> {otherMember ? 'and all the moments ahead.' : 'your person has not joined yet.'}</div></div>
              <div className="stat-card"><div className="stat-top"><span>Little messages</span><span>♡</span></div><div className="stat-number">{messages.length}<small> shared</small></div><div className="stat-foot">A conversation of your own.</div></div>
              <div className="stat-card next-card"><div className="stat-top"><span>Dates to remember</span><span>↗</span></div><div className="next-date"><b>{events.length}</b><span>SAVED</span></div><div className="next-title">On your shared calendar</div></div>
            </section>
            <section className="content-grid">
              <div className="feed-section">
                <div className="section-heading"><div><div className="eyebrow">THE LITTLE THINGS</div><h2>Our logbook</h2></div><button className="text-button" onClick={() => setActive('letters')}>Letters & notes ↗</button></div>
                <form className="composer card" onSubmit={sendNote}>
                  <div className="composer-head"><span className="avatar avatar-you">{initials(myName)}</span><div><strong>Leave a little something</strong><small>For your favourite person to find.</small></div></div>
                  <textarea value={noteText} onChange={e => setNoteText(e.target.value)} placeholder="Something on your mind…" rows="3" maxLength={10000}/>
                  <div className="composer-actions"><span className="composer-hint">Shared with {otherName}</span><button className="primary-button" disabled={!noteText.trim() || busyAction === 'note'}>Save this note ↗</button></div>
                </form>
                <div className="timeline">
                  {visibleNotes.slice(0, 12).map(note => <article className="moment" key={note.id}><div className="timeline-line"><span className={note.author_id === user.id ? 'avatar avatar-you' : 'avatar avatar-them'}>{initials(note.author_id === user.id ? myName : otherName)}</span></div><div className="moment-body"><div className="moment-meta"><strong>{note.author_id === user.id ? 'You' : otherName}</strong><span>{formatDate(note.created_at)}</span></div><p className="moment-text">{note.body}</p></div></article>)}
                  {!visibleNotes.length && <EmptyState icon="✧" title="A page waiting for its first note." text="Leave a thought, a tiny update, or something you don't want to forget."/>}
                </div>
              </div>
              <aside className="right-column">
                <div className="section-heading compact"><div><div className="eyebrow">A LITTLE WHILE FROM NOW</div><h2>Coming up</h2></div><button className="icon-button" onClick={() => setActive('calendar')}>↗</button></div>
                <div className="upcoming-card card">{events.slice(0, 3).map(item => <div className="event-row" key={item.id}><div className="event-date"><b>{new Date(item.event_date + 'T12:00:00').getDate()}</b><small>{new Date(item.event_date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}</small></div><div className="event-info"><strong>{item.title}</strong><small>{item.description || 'A date to remember'}</small></div><span className="event-mark">♡</span></div>)}{!events.length && <p className="empty-inline">Your next lovely date belongs here.</p>}<button className="add-event-link" onClick={() => setActive('calendar')}>＋ Add a date to remember</button></div>
                <div className="quote-card"><span className="quote-mark">“</span><p>In a world full of places, this is my favourite one.</p><small>A THOUGHT FOR THE TWO OF YOU</small><span className="quote-star">✳</span></div>
                <button className="room-card" onClick={() => setShowRoomSettings(true)}><span className="room-icon">⌘</span><span><b>Your space, your rules</b><small>Two members. Private by design.</small></span><span className="room-arrow">↗</span></button>
              </aside>
            </section>
          </section>}

          {active === 'chat' && <section className="inner-page chat-page"><div className="eyebrow">A CONVERSATION OF YOUR OWN</div><h1>Our <em>little room.</em></h1><p className="subheading">Messages and voice notes, just between the two of you.</p><div className="chat-card card"><div className="chat-topline"><span className="live-dot"/>{otherMember ? (onlineUsers.includes(otherMember.id) ? otherName + ' is here now' : 'A private conversation') : 'Waiting for your person to join'}<span className="end-to-end-label">ROOM-PRIVATE</span></div><div className="chat-messages">{messages.map(message => <article className={message.sender_id === user.id ? 'chat-message mine' : 'chat-message theirs'} key={message.id}><div className="chat-author">{message.sender_id === user.id ? 'You' : message.sender_name}</div>{message.kind === 'audio' ? <div className="audio-bubble"><span>♫</span><audio controls preload="metadata" src={message.media_url || undefined}/><small>{message.duration_seconds ? Math.floor(message.duration_seconds / 60) + ':' + String(message.duration_seconds % 60).padStart(2, '0') : 'Voice note'}</small></div> : <p>{message.body}</p>}<div className="chat-message-foot"><time>{formatDate(message.created_at, { hour: 'numeric', minute: '2-digit' })}</time><button className={message.reactions.some(item => item.user_id === user.id) ? 'reaction-button reacted' : 'reaction-button'} onClick={() => toggleReaction(message)} aria-label="React with love">♥ {message.reactions.length || ''}</button></div></article>)}{!messages.length && <EmptyState icon="♡" title="Your conversation starts here." text="Send a message or leave a voice note. The first hello is yours."/>}<div ref={chatEndRef}/></div><form className="chat-composer" onSubmit={sendMessage}><button type="button" className={recording ? 'record-button recording' : 'record-button'} onClick={recording ? stopVoiceRecording : startVoiceRecording} title={recording ? 'Stop and send voice note' : 'Record voice note'}>{recording ? '■' : '♫'}</button><input value={messageText} onChange={e => setMessageText(e.target.value)} placeholder={recording ? 'Recording… ' + recordingSeconds + 's — press ■ to send' : 'Write something lovely…'} disabled={recording} maxLength={5000}/><button className="send-button" disabled={!messageText.trim() || busyAction === 'message'}>Send ↗</button></form></div></section>}

          {active === 'calendar' && <section className="inner-page"><div className="eyebrow">ALL THE DAYS AHEAD</div><h1>Our <em>calendar.</em></h1><p className="subheading">Little plans, important dates, and days worth remembering.</p><div className="calendar-layout"><section className="calendar-card card"><div className="calendar-head"><button className="icon-button" onClick={() => setCalendarOffset(value => value - 1)}>‹</button><h2>{monthLabel}</h2><button className="icon-button" onClick={() => setCalendarOffset(value => value + 1)}>›</button></div><div className="calendar-grid">{['S','M','T','W','T','F','S'].map((day, index) => <span className="weekday" key={index}>{day}</span>)}{calendarDays.map((day, index) => <span key={index} className={day === currentDate.getDate() && calendarDate.getMonth() === currentDate.getMonth() && calendarDate.getFullYear() === currentDate.getFullYear() ? 'calendar-day today' : 'calendar-day'}>{day || ''}{eventsInMonth.some(item => new Date(item.event_date + 'T12:00:00').getDate() === day) && <i/>}</span>)}</div><div className="calendar-legend"><span><i className="legend-today"/> Today</span><span><i className="legend-event"/> Our dates</span></div></section><section className="dates-panel"><div className="section-heading"><div><div className="eyebrow">SAVE THE DATE</div><h2>Things to look forward to</h2></div></div><form className="event-form card" onSubmit={sendEvent}><label>What should we remember?<input value={eventTitle} onChange={e => setEventTitle(e.target.value)} placeholder="A birthday, a date, a little plan…" required maxLength={120}/></label><div className="event-form-row"><label>Date<input type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} required/></label><label>Little detail<input value={eventDescription} onChange={e => setEventDescription(e.target.value)} placeholder="Optional"/></label></div><button className="primary-button" disabled={busyAction === 'event'}>＋ Save to our calendar</button></form>{events.map(item => <div className="date-list-item card" key={item.id}><div className="event-date"><b>{new Date(item.event_date + 'T12:00:00').getDate()}</b><small>{new Date(item.event_date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}</small></div><div className="event-info"><strong>{item.title}</strong><small>{formatDate(item.event_date + 'T12:00:00', { dateStyle: 'full' })}{item.description ? ' · ' + item.description : ''}</small></div><button className="delete-button" onClick={() => deleteEvent(item.id)} aria-label="Delete event">×</button></div>)}{!events.length && <EmptyState icon="▦" title="A calendar full of possibilities." text="Save your first important date above."/>}</section></div></section>}

          {active === 'memories' && <section className="inner-page"><div className="eyebrow">A COLLECTION OF US</div><h1>Memory <em>lane.</em></h1><p className="subheading">The moments that make an ordinary day feel like something.</p><div className="memory-upload card"><div><div className="eyebrow">KEEP THIS ONE</div><h2>Add a memory</h2><p>Choose a photo and add a little caption. It will be saved privately for both of you.</p></div><input value={memoryCaption} onChange={e => setMemoryCaption(e.target.value)} placeholder="A tiny note about this moment…"/><input ref={photoInputRef} type="file" accept="image/*" hidden onChange={uploadMemory}/><button className="primary-button" disabled={busyAction === 'memory'} onClick={() => photoInputRef.current?.click()}>{busyAction === 'memory' ? 'Uploading…' : '＋ Choose a photo'}</button></div><div className="memory-grid">{memories.map(memory => <article className="memory-card card" key={memory.id}>{memory.media_url ? <img src={memory.media_url} alt={memory.caption || 'A shared memory'}/> : <div className="memory-image-placeholder">Photo unavailable</div>}<div className="memory-card-copy"><small>{memory.author_name} · {formatDate(memory.created_at)}</small><p>{memory.caption || 'A moment worth keeping.'}</p><button className="delete-button" onClick={() => deleteMemory(memory)} aria-label="Delete memory">×</button></div></article>)}</div>{!memories.length && <EmptyState icon="♡" title="Every memory has a place here." text="Add your first photograph to start collecting your favourites."/>}</section>}

          {active === 'letters' && <section className="inner-page"><div className="eyebrow">WORDS TO KEEP</div><h1>Little <em>letters.</em></h1><p className="subheading">Write something they can come back to whenever they need it.</p><form className="letter-compose card" onSubmit={sendLetter}><div className="letter-top"><span>✉</span><small>A LETTER FOR YOUR PERSON</small></div><textarea rows="7" value={letterText} onChange={e => setLetterText(e.target.value)} placeholder="Dear you, …" maxLength={10000}/><label className="unlock-label">Keep it sealed until (optional)<input type="datetime-local" value={letterUnlock} onChange={e => setLetterUnlock(e.target.value)} min={new Date().toISOString().slice(0, 16)}/></label><div className="letter-bottom"><span>Some words are worth keeping.</span><button className="primary-button" disabled={!letterText.trim() || busyAction === 'letter'}>Save letter ↗</button></div></form><div className="saved-letters">{visibleLetters.map(letter => { return <article className="saved-letter card" key={letter.id}><small>{letter.author_id === user.id ? 'FROM YOU' : 'FROM YOUR PERSON'} · {formatDate(letter.created_at)}</small>{letter.unlock_at && <div className="letter-seal">{new Date(letter.unlock_at) > new Date() ? '◷ Sealed until ' + formatDate(letter.unlock_at) : '✧ Opened for you'}</div>}<p>{letter.body}</p><span>♡</span></article>})}{!visibleLetters.length && <EmptyState icon="✉" title="Some words are worth waiting for." text="Write a letter, or seal one for a future date."/>}</div></section>}
        </div>
        <footer className="footer"><span>us-space <b>✳</b> a little place for two.</span><span>PRIVATE BY DESIGN · ROOM OF TWO</span></footer>
      </section>

      <nav className="mobile-nav">{navItems.map(item => <button key={item.id} className={active === item.id ? 'mobile-nav-item active' : 'mobile-nav-item'} onClick={() => setActive(item.id)}><span>{item.icon}</span><small>{item.label}</small></button>)}</nav>

      {showRoomSettings && <div className="modal-backdrop" onClick={() => setShowRoomSettings(false)}><section className="modal card" onClick={event => event.stopPropagation()}><button className="modal-close" onClick={() => setShowRoomSettings(false)}>×</button><div className="modal-symbol">⌘</div><div className="eyebrow">YOUR PRIVATE CORNER</div><h2>{room.name}</h2><p>Only two accounts can be members. Invites are one-use and expire after seven days.</p><div className="member-list">{members.map(member => <div className="member-row" key={member.id}><span className={member.id === user.id ? 'avatar avatar-you' : 'avatar avatar-them'}>{initials(member.display_name)}</span><span><b>{member.display_name}{member.id === user.id ? ' (you)' : ''}</b><small>{member.role === 'owner' ? 'Room creator' : 'Room member'}</small></span><i>{onlineUsers.includes(member.id) ? 'Online' : 'Member'}</i></div>)}</div>{pendingInvite && <div className="room-code"><span>{pendingInvite}</span><button onClick={copyInvite}>Copy</button></div>}{members.length < 2 && <button className="primary-button wide-button invite-button" onClick={createInvite} disabled={inviteBusy}>{inviteBusy ? 'Creating invite…' : pendingInvite ? 'Create a fresh invite ↻' : '＋ Create invite code'}</button>}<button className="danger-button" onClick={leaveRoom}>Leave this room</button></section></div>}
    </main>
  )
}

function Feedback({ error, notice }) {
  return <>{error && <div className="feedback error-feedback" role="alert">{error}</div>}{notice && <div className="feedback notice-feedback" role="status">{notice}</div>}</>
}

function EmptyState({ icon, title, text }) {
  return <div className="empty-state"><span>{icon}</span><strong>{title}</strong><p>{text}</p></div>
}

export default App
