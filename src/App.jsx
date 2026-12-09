import { useEffect, useRef, useState } from 'react'
import './App.css'

const initialNotes = [
  { id: 1, author: 'You', avatar: 'A', time: 'Today · 9:41 AM', type: 'note', text: 'Saw the prettiest little patch of sunlight on my way back. Thought you would have liked it.', mood: '☀️' },
  { id: 2, author: 'Your person', avatar: '♡', time: 'Yesterday · 11:18 PM', type: 'voice', text: 'A tiny voice note before sleep', duration: '0:18' },
  { id: 3, author: 'You', avatar: 'A', time: 'Dec 7 · 8:06 PM', type: 'note', text: 'One day we should take a train somewhere with no itinerary. Just us and a window seat.', mood: '✦' },
]
const initialEvents = [
  { day: 12, month: 'DEC', title: 'Our little date', detail: 'Something to look forward to', kind: 'heart' },
  { day: 18, month: 'DEC', title: 'A day to remember', detail: 'Add your own note here', kind: 'star' },
  { day: 24, month: 'DEC', title: 'Christmas Eve', detail: 'A little countdown', kind: 'sparkle' },
]
const navItems = [
  { id: 'home', label: 'Today', icon: '⌂' },
  { id: 'letters', label: 'Letters', icon: '✉' },
  { id: 'calendar', label: 'Calendar', icon: '▦' },
  { id: 'memories', label: 'Memories', icon: '♡' },
]
const Icon = ({ children, className = '' }) => <span className={`icon ${className}`} aria-hidden="true">{children}</span>

function App() {
  const [active, setActive] = useState('home')
  const [notes, setNotes] = useState(() => { try { return JSON.parse(localStorage.getItem('us-space:notes')) || initialNotes } catch { return initialNotes } })
  const [events, setEvents] = useState(() => { try { return JSON.parse(localStorage.getItem('us-space:events')) || initialEvents } catch { return initialEvents } })
  const [composer, setComposer] = useState('')
  const [showRoom, setShowRoom] = useState(false)
  const [roomCode, setRoomCode] = useState('')
  const [showEvent, setShowEvent] = useState(false)
  const [calendarOffset, setCalendarOffset] = useState(0)
  const [recording, setRecording] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [eventTitle, setEventTitle] = useState('')
  const [letter, setLetter] = useState('')
  const [letters, setLetters] = useState(() => { try { return JSON.parse(localStorage.getItem('us-space:letters')) || [] } catch { return [] } })
  const fileRef = useRef(null)
  useEffect(() => { try { localStorage.setItem('us-space:notes', JSON.stringify(notes.filter(note => !note.audioUrl))) } catch { /* Storage may be unavailable in private browsing. */ } }, [notes])
  useEffect(() => { try { localStorage.setItem('us-space:events', JSON.stringify(events)) } catch { /* Storage may be unavailable in private browsing. */ } }, [events])
  useEffect(() => { try { localStorage.setItem('us-space:letters', JSON.stringify(letters)) } catch { /* Storage may be unavailable in private browsing. */ } }, [letters])
  const now = new Date()
  const dateLabel = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(now)
  const calendarDate = new Date(now.getFullYear(), now.getMonth() + calendarOffset, 1)
  const monthLabel = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(calendarDate)
  const firstDay = calendarDate.getDay()
  const daysInMonth = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 0).getDate()
  const calendarDays = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]

  const addNote = () => {
    if (!composer.trim()) return
    setNotes([{ id: Date.now(), author: 'You', avatar: 'A', time: 'Just now', type: 'note', text: composer.trim(), mood: '♡' }, ...notes])
    setComposer('')
  }
  const addEvent = () => {
    if (!eventTitle.trim()) return
    setEvents([...events, { day: now.getDate(), month: new Intl.DateTimeFormat('en', { month: 'short' }).format(now).toUpperCase(), title: eventTitle, detail: 'Just added', kind: 'sparkle' }])
    setEventTitle('')
    setShowEvent(false)
  }
  const saveLetter = () => {
    if (!letter.trim()) return
    setLetters([{ id: Date.now(), text: letter, date: 'Just now' }, ...letters])
    setLetter('')
  }
  const recorderRef = useRef(null)
  const toggleRecording = async () => {
    setVoiceError('')
    if (recording) {
      recorderRef.current?.stop()
      setRecording(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Voice recording is not supported in this browser.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      const chunks = []
      const startedAt = Date.now()
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
        const audioUrl = URL.createObjectURL(blob)
        const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
        setNotes(current => [{ id: Date.now(), author: 'You', avatar: 'A', time: 'Just now', type: 'voice', text: 'Voice note', duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, audioUrl }, ...current])
        stream.getTracks().forEach(track => track.stop())
      }
      recorderRef.current = recorder
      recorder.start()
      setRecording(true)
    } catch {
      setVoiceError('Microphone access was blocked. Allow microphone access and try again.')
    }
  }

  return (
    <main className="app-shell">
      <aside className="side-rail">
        <button className="brand" onClick={() => setActive('home')} aria-label="Go home"><span className="brand-mark">u.</span><span>us-space</span></button>
        <div className="rail-label">YOUR SPACE</div>
        <nav className="side-nav">
          {navItems.map(item => <button key={item.id} className={active === item.id ? 'nav-item active' : 'nav-item'} onClick={() => setActive(item.id)}><Icon>{item.icon}</Icon><span>{item.label}</span></button>)}
        </nav>
        <div className="rail-bottom">
          <div className="people-stack"><span className="avatar avatar-you">A</span><span className="avatar avatar-them">♡</span></div>
          <div><strong>Just the two of us</strong><small>Your private corner</small></div>
          <button className="tiny-icon" onClick={() => setShowRoom(true)} aria-label="Room settings">···</button>
        </div>
      </aside>

      <section className="main-column">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark">u.</span> us-space</div>
          <div className="top-date"><span className="live-dot"/> YOUR LITTLE UNIVERSE <span className="top-separator">/</span> {dateLabel.toUpperCase()}</div>
          <button className="profile-button" onClick={() => setShowRoom(true)}><span className="avatar avatar-you">A</span><span className="avatar avatar-them">♡</span><span className="profile-label">Our room</span></button>
        </header>

        {active === 'home' && <div className="page-content">
          <section className="welcome-row">
            <div><div className="eyebrow">{dateLabel.toUpperCase()} <span>✳</span></div><h1>A space for <em>us.</em></h1><p className="subheading">A little place to leave pieces of your day.</p></div>
            <div className="moon-art" aria-hidden="true"><div className="moon"/> <span className="spark s1">✧</span><span className="spark s2">·</span><span className="spark s3">✦</span></div>
          </section>
          <section className="stats-grid">
            <div className="stat-card days-card"><div className="stat-top"><span>A room made for</span><span>↗</span></div><div className="stat-number">02<small> people</small></div><div className="stat-foot"><span className="heart-pulse">♥</span> just the two of you.</div></div>
            <div className="stat-card"><div className="stat-top"><span>Little moments</span><Icon>✧</Icon></div><div className="stat-number">{notes.length + letters.length + 31}<small> saved</small></div><div className="stat-foot">Every small thing matters.</div></div>
            <div className="stat-card next-card"><div className="stat-top"><span>Next on our calendar</span><Icon>↗</Icon></div><div className="next-date"><b>{events[0]?.day || '—'}</b><span>{events[0]?.month || 'SOON'}</span></div><div className="next-title">{events[0]?.title || 'Something lovely'}</div></div>
          </section>
          <section className="content-grid">
            <div className="feed-section">
              <div className="section-heading"><div><div className="eyebrow">THE LITTLE THINGS</div><h2>Our logbook</h2></div><button className="text-button" onClick={() => setActive('memories')}>All moments <span>↗</span></button></div>
              <div className="composer card">
                <div className="composer-head"><span className="avatar avatar-you">A</span><div><strong>Leave a little something</strong><small>For your favourite person to find.</small></div></div>
                <textarea value={composer} onChange={e => setComposer(e.target.value)} placeholder="Something on your mind…" rows="3"/>
                <div className="composer-actions"><div className="composer-tools"><button title="Add a photo" onClick={() => fileRef.current?.click()}>▧</button><button title={recording ? 'Stop recording' : 'Record voice note'} onClick={toggleRecording}>{recording ? '■' : '♫'}</button><input ref={fileRef} type="file" accept="image/*" hidden onChange={e => e.target.files?.[0] && setComposer(`${composer} [Photo: ${e.target.files[0].name}]`)}/></div><button className="primary-button" onClick={addNote} disabled={!composer.trim()}>Leave a note <span>↗</span></button></div>{voiceError && <p className="voice-error">{voiceError}</p>}
              </div>
              <div className="timeline">{notes.map(note => <article className="moment" key={note.id}><div className="timeline-line"><span className={note.author === 'You' ? 'avatar avatar-you' : 'avatar avatar-them'}>{note.avatar}</span></div><div className="moment-body"><div className="moment-meta"><strong>{note.author}</strong><span>{note.time}</span></div>{note.type === 'voice' ? <div className="voice-card">{note.audioUrl ? <audio controls preload="metadata" src={note.audioUrl}/> : <><button className="play-button" aria-label="Sample voice note">▶</button><div className="waveform">{Array.from({ length: 30 }, (_, i) => <i key={i} style={{ height: `${12 + ((i * 17) % 25)}px` }}/>)}</div></>}<small>{note.duration}</small></div> : <p className="moment-text">{note.text}</p>}<div className="moment-reaction">{note.mood || '♡'} <span>·</span> <button onClick={() => setNotes(notes.map(n => n.id === note.id ? { ...n, mood: n.mood === '♥' ? '♡' : '♥' } : n))}>send a little love</button></div></div></article>)}</div>
            </div>
            <aside className="right-column">
              <div className="section-heading compact"><div><div className="eyebrow">A LITTLE WHILE FROM NOW</div><h2>Coming up</h2></div><button className="icon-button" onClick={() => setActive('calendar')}>↗</button></div>
              <div className="upcoming-card card">{events.slice(0, 3).map((ev, i) => <div className="event-row" key={i}><div className="event-date"><b>{ev.day}</b><small>{ev.month}</small></div><div className="event-info"><strong>{ev.title}</strong><small>{ev.detail}</small></div><span className="event-mark">{ev.kind === 'heart' ? '♡' : ev.kind === 'star' ? '✧' : '✳'}</span></div>)}<button className="add-event-link" onClick={() => setShowEvent(true)}>＋ Add a date to remember</button></div>
              <div className="quote-card"><span className="quote-mark">“</span><p>In a world full of places, this is my favourite one.</p><small>A THOUGHT FOR THE TWO OF YOU</small><span className="quote-star">✳</span></div>
              <button className="room-card" onClick={() => setShowRoom(true)}><span className="room-icon">⌘</span><span><b>Your space, your rules</b><small>Invite one person. Keep it yours.</small></span><span className="room-arrow">↗</span></button>
            </aside>
          </section>
        </div>}

        {active === 'calendar' && <div className="page-content inner-page"><div className="eyebrow">ALL THE DAYS AHEAD</div><h1>Our <em>calendar.</em></h1><p className="subheading">Little plans, important dates, and days worth remembering.</p><div className="calendar-layout"><section className="calendar-card card"><div className="calendar-head"><button className="icon-button" onClick={() => setCalendarOffset(value => value - 1)}>‹</button><h2>{monthLabel}</h2><button className="icon-button" onClick={() => setCalendarOffset(value => value + 1)}>›</button></div><div className="calendar-grid">{['S','M','T','W','T','F','S'].map((d,i)=><span className="weekday" key={i}>{d}</span>)}{calendarDays.map((d,i)=><span key={i} className={calendarDate.getMonth() === now.getMonth() && calendarDate.getFullYear() === now.getFullYear() && d === now.getDate() ? 'calendar-day today' : 'calendar-day'}>{d || ''}{events.some(e => e.day === d && e.month === new Intl.DateTimeFormat('en', { month: 'short' }).format(calendarDate).toUpperCase()) && <i/>}</span>)}</div><div className="calendar-legend"><span><i className="legend-today"/> Today</span><span><i className="legend-event"/> Our dates</span></div></section><section className="dates-panel"><div className="section-heading"><div><div className="eyebrow">SAVE THE DATE</div><h2>Things to look forward to</h2></div><button className="primary-button" onClick={() => setShowEvent(true)}>＋ Add date</button></div>{events.map((ev,i)=><div className="date-list-item card" key={i}><div className="event-date"><b>{ev.day}</b><small>{ev.month}</small></div><div className="event-info"><strong>{ev.title}</strong><small>{ev.detail}</small></div><span className="event-mark">♡</span></div>)}</section></div></div>}

        {active === 'memories' && <div className="page-content inner-page"><div className="eyebrow">A COLLECTION OF US</div><h1>Memory <em>lane.</em></h1><p className="subheading">The moments that make an ordinary day feel like something.</p><div className="memory-intro card"><div className="memory-symbol">✧</div><div><h2>Every memory has a place here.</h2><p>Photos, little notes, unexpected moments. Start collecting your favourites.</p></div></div><div className="memory-list">{notes.map(n=><div className="memory-entry card" key={n.id}><span className="memory-entry-icon">{n.type === 'voice' ? '♫' : '♡'}</span><div><small>{n.time}</small><p>{n.text}</p></div></div>)}</div></div>}

        {active === 'letters' && <div className="page-content inner-page"><div className="eyebrow">WORDS TO KEEP</div><h1>Little <em>letters.</em></h1><p className="subheading">Write something they can come back to whenever they need it.</p><section className="letter-compose card"><div className="letter-top"><span>✉</span><small>A LETTER FOR YOUR PERSON</small></div><textarea rows="7" value={letter} onChange={e => setLetter(e.target.value)} placeholder="Dear you, …"/><div className="letter-bottom"><span>Some words are worth keeping.</span><button className="primary-button" onClick={saveLetter} disabled={!letter.trim()}>Save letter ↗</button></div></section>{letters.map(l=><article className="saved-letter card" key={l.id}><small>{l.date} · FROM YOU</small><p>{l.text}</p><span>♡</span></article>)}</div>}
        <footer className="footer"><span>us-space <b>✳</b> a little place for two.</span><span>MADE OF LITTLE THINGS · EST. 2026</span></footer>
      </section>

      <nav className="mobile-nav">{navItems.map(item=><button key={item.id} className={active === item.id ? 'mobile-nav-item active' : 'mobile-nav-item'} onClick={() => setActive(item.id)}><span>{item.icon}</span><small>{item.label}</small></button>)}</nav>

      {showRoom && <div className="modal-backdrop" onClick={() => setShowRoom(false)}><section className="modal card" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setShowRoom(false)}>×</button><div className="modal-symbol">⌘</div><div className="eyebrow">A PRIVATE CORNER</div><h2>{joined ? 'Your room is ready.' : 'Make this space yours.'}</h2><p>Keep this little universe between two people. Share the room code with the person you want here.</p><div className="room-code">{roomCode || 'US-2HEARTS'} <button onClick={() => navigator.clipboard?.writeText(roomCode || 'US-2HEARTS')}>Copy demo code</button></div><div className="modal-divider">OR JOIN THEIR SPACE</div><input className="modal-input" value={roomCode} onChange={e => setRoomCode(e.target.value)} placeholder="Enter an invite code"/><button className="primary-button full-button" onClick={() => setShowRoom(false)}>Close preview <span>↗</span></button><small className="demo-note">Preview only — secure room creation and invite verification need a backend.</small></section></div>}
      {showEvent && <div className="modal-backdrop" onClick={() => setShowEvent(false)}><section className="modal card" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setShowEvent(false)}>×</button><div className="modal-symbol">♡</div><div className="eyebrow">SAVE A LITTLE MOMENT</div><h2>Add to our calendar.</h2><input className="modal-input" value={eventTitle} onChange={e => setEventTitle(e.target.value)} placeholder="What should we remember?"/><button className="primary-button full-button" onClick={addEvent}>Save this date ↗</button></section></div>}
    </main>
  )
}

export default App
