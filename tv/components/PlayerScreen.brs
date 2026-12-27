sub init()
    m.video = m.top.findNode("video")
    m.stats = m.top.findNode("stats")
    m.statsText = m.top.findNode("statsText")
    m.timer = m.top.findNode("statsTimer")
    m.timer.observeField("fire", "pollStats")
    m.jump = m.top.findNode("jump")
    m.timeLabel = m.top.findNode("time")
    m.timeline = m.top.findNode("timeline")
    m.prepared = m.top.findNode("prepared")
    m.elapsed = m.top.findNode("elapsed")
    m.playhead = m.top.findNode("playhead")
    m.destination = m.top.findNode("destination")
    m.remaining = m.top.findNode("remaining")
    m.controls = m.top.findNode("controls")
    m.help = m.top.findNode("helpTimer")
    m.help.observeField("fire", "hideHelp")
    m.target = -1
    m.saved = -1
    m.sequence = 0
    m.finished = false
    m.started = false
    m.inspecting = false
    m.lastStats = ""
end sub

function takeFocus(params as dynamic) as boolean
    if m.top.data.streamFormat = "hls"
        m.top.setFocus(true)
    else
        m.video.setFocus(true)
    end if
    return true
end function

sub onData()
    d = m.top.data
    m.hls = (d.streamFormat = "hls")
    if m.hls
        m.video.enableUI = false
        m.top.findNode("playTitle").text = d.displayTitle
        m.video.observeField("position", "onPosition")
        m.lastStats = "Preparando video..."
    end if
    content = CreateObject("roSGNode", "ContentNode")
    content.url = d.url
    content.streamFormat = d.streamFormat
    content.title = d.displayTitle
    if d.streamFormat <> "hls" and d.start > 0 then content.playStart = d.start

    tracks = []
    if d.subtitles <> invalid
        for each s in d.subtitles
            tracks.push({ Language: s.lang, TrackName: s.url, Description: s.label })
        end for
    end if
    if tracks.count() > 0 then content.SubtitleTracks = tracks

    m.video.content = content
    m.video.observeField("state", "onState")

    ' Subtítulos automáticos (el servidor decide: por ejemplo, si el audio no es en español).
    if d.subtitleDefault <> invalid and d.subtitleDefault >= 0 and d.subtitleDefault < tracks.count()
        m.video.globalCaptionMode = "On"
        m.video.subtitleTrack = tracks[d.subtitleDefault].TrackName
    end if

    m.video.control = "play"
    m.timer.control = "start"
end sub

sub onState()
    state = m.video.state
    if state = "playing"
        m.stats.visible = false
        if not m.started
            m.started = true
            chooseAudio()
            ' HLS que todavía se está generando: asegurar que arranque desde el principio.
            if m.top.data.streamFormat = "hls"
                initial = m.top.data.start - m.top.data.offset
                if abs(m.video.position - initial) > 1 then m.video.seek = initial
            else if m.top.data.start > 0 and abs(m.video.position - m.top.data.start) > 3
                m.video.seek = m.top.data.start
            end if
        end if
        if m.hls then revealTime()
    else if state = "paused"
        savePosition({})
        if m.top.data.streamFormat = "hls" then showTime()
    else if state = "buffering"
        m.statsText.text = m.lastStats
        m.stats.visible = (m.lastStats <> "")
    else if state = "error"
        msg = m.video.errorMsg
        if msg = invalid or msg = "" then msg = "Error desconocido"
        m.top.action = { type: "playerError", message: "No se pudo reproducir: " + msg + " (código " + m.video.errorCode.ToStr() + ")" }
    else if state = "finished"
        m.finished = true
        d = m.top.data
        if d.autoNext = true and (d.duration <= 0 or currentSecond() >= d.duration - 15 or m.saved >= d.duration - 15)
            m.top.action = { type: "finished" }
        else
            m.top.action = { type: "close" }
        end if
    end if
end sub

' Elige la pista de audio que decidió el servidor (idioma preferido y códec compatible).
sub chooseAudio()
    d = m.top.data
    langs = d.audioLangs
    available = m.video.availableAudioTracks
    print "[player] modo: "; d.mode; " / "; d.reason
    if available <> invalid
        for each t in available
            print "[player] pista de audio: "; t.Track; " idioma="; t.Language; " formato="; t.Format; " nombre="; t.Name
        end for
    end if
    if available = invalid or available.count() < 2 then return

    ' Buscar la pista que eligió el servidor: mismo idioma y mismo formato (AAC, AC3...).
    codec = LCase(safeStr(d.audioCodec))
    lang = LCase(safeStr(d.audioLang))
    best = invalid
    bestScore = 0
    for each t in available
        score = 0
        if lang <> "" and lang <> "und" and LCase(safeStr(t.Language)) = lang then score = score + 2
        fmt = LCase(safeStr(t.Format))
        if codec <> "" and fmt <> "" and Instr(1, fmt, codec) > 0 then score = score + 1
        if score > bestScore
            best = t
            bestScore = score
        end if
    end for
    if best = invalid then return
    print "[player] usando pista "; safeStr(best.Track)
    if safeStr(best.Track) <> "" and best.Track <> m.video.currentAudioTrack then m.video.audioTrack = best.Track
end sub

function safeStr(v as dynamic) as string
    if v = invalid then return ""
    if type(v) = "String" or type(v) = "roString" then return v
    return v.ToStr()
end function

sub pollStats()
    if m.video.state = "playing" and abs(currentSecond() - m.saved) >= 10 then savePosition({})
    if m.video.state <> "buffering" and m.started and not m.inspecting then return
    if m.statsTask <> invalid then return
    t = CreateObject("roSGNode", "ApiTask")
    t.url = m.global.serverUrl + "/api/status?hash=" + m.top.data.hash
    t.timeoutMs = 5000
    t.observeField("response", "onStats")
    t.control = "RUN"
    m.statsTask = t
end sub

sub onStats(msg as object)
    m.statsTask = invalid
    r = msg.getData()
    if r = invalid or not r.ok then return
    d = r.data
    m.lastStats = "Descargado  " + d.progress.ToStr() + "%     " + speedLine(d, currentSecond())
    m.statsText.text = m.lastStats
    m.stats.visible = (m.video.state = "buffering" or m.inspecting)
end sub

sub onActive()
    if not m.top.active
        m.timer.control = "stop"
        m.help.control = "stop"
        m.video.control = "stop"
        m.video.content = invalid
    end if
end sub

function currentSecond() as integer
    return Int(m.video.position) + m.top.data.offset
end function

function savePosition(params as dynamic) as boolean
    if not m.started then return false
    d = m.top.data
    seconds = currentSecond()
    if m.finished and d.duration > 0 and seconds = d.offset then seconds = d.duration
    if not m.finished and (seconds = m.saved or seconds <= 0) then return false
    m.saved = seconds
    m.sequence = m.sequence + 1
    url = m.global.serverUrl + "/api/progress?token=" + d.token.ToStr() + "&position=" + seconds.ToStr() + "&seq=" + m.sequence.ToStr()
    if m.finished then url = url + "&finished=1"
    t = CreateObject("roSGNode", "ApiTask")
    t.url = url
    t.timeoutMs = 5000
    t.control = "RUN"
    m.progressTask = t
    return true
end function

function formatTime(seconds as integer) as string
    return Int(seconds / 3600).ToStr() + ":" + Right("0" + (Int(seconds / 60) mod 60).ToStr(), 2) + ":" + Right("0" + (seconds mod 60).ToStr(), 2)
end function

sub onPosition()
    if m.jump.visible then showTime()
end sub

sub revealTime()
    showTime()
    m.help.control = "stop"
    m.help.control = "start"
end sub

sub showTime()
    d = m.top.data
    nowSec = currentSecond()
    point = nowSec
    label = formatTime(nowSec)
    m.controls.text = "Izq/Der  30 s     REW/FF  5 min     OK  Pausa"
    if m.video.state = "paused" then m.controls.text = "En pausa     OK  Reanudar     Izq/Der  30 s     REW/FF  5 min"
    if m.target >= 0
        point = m.target
        label = "Ir a " + formatTime(point)
        m.controls.text = "OK  Confirmar     Atrás  Cancelar     Izq/Der  30 s     REW/FF  5 min"
    end if
    ' El tramo generado por FFmpeg empieza en offset. Puede ser mucho más corto que la película.
    readyEnd = d.offset + Int(m.video.duration)
    total = d.duration
    if total > 0
        label = label + "  /  " + formatTime(total)
        leftSec = total - point
        if leftSec < 0 then leftSec = 0
        m.remaining.text = "Quedan " + formatTime(leftSec)
    else
        total = readyEnd
        if point > total then total = point
        m.remaining.text = "Listo hasta " + formatTime(readyEnd)
    end if
    m.timeline.visible = (total > 0)
    if total > 0
        scale = 1600.0 / total
        if readyEnd > total then readyEnd = total
        if nowSec > total then nowSec = total
        m.prepared.translation = [d.offset * scale, 0]
        m.prepared.width = (readyEnd - d.offset) * scale
        m.elapsed.width = nowSec * scale
        m.playhead.translation = [nowSec * scale - 4, -7]
        m.destination.visible = (m.target >= 0)
        if m.destination.visible then m.destination.translation = [point * scale - 9, -12]
    end if
    m.timeLabel.text = label
    m.jump.visible = true
end sub

sub hideHelp()
    m.inspecting = false
    if m.video.state <> "buffering" then m.stats.visible = false
    if m.target < 0 and m.video.state <> "paused" then m.jump.visible = false
end sub

' El control nativo sólo conoce la parte de HLS que ya generó ffmpeg.
function onKeyEvent(key as string, press as boolean) as boolean
    if not press or m.top.data.streamFormat <> "hls" then return false
    if key = "back" and m.target >= 0
        m.target = -1
        revealTime()
        return true
    end if
    if not m.started then return false
    if key = "up" or key = "down"
        revealTime()
        m.inspecting = (key = "up")
        if m.inspecting then pollStats()
        return true
    end if
    delta = 0
    if key = "right" then delta = 30
    if key = "left" then delta = -30
    if key = "fastforward" then delta = 300
    if key = "rewind" then delta = -300
    if delta <> 0
        if m.target < 0 then m.target = currentSecond()
        m.target = m.target + delta
        if m.target < 0 then m.target = 0
        if m.target > 86400 then m.target = 86400
        if m.top.data.duration > 0 and m.target >= m.top.data.duration then m.target = m.top.data.duration - 1
        showTime()
        return true
    end if
    if (key = "OK" or key = "play") and m.target >= 0
        relative = m.target - m.top.data.offset
        if relative >= 0 and relative < m.video.duration - 2
            m.video.seek = relative
            m.target = -1
            revealTime()
        else
            m.top.action = { type: "jump", seconds: m.target }
        end if
        return true
    end if
    if key = "play" or key = "OK"
        if m.video.state = "paused"
            m.video.control = "resume"
            m.jump.visible = false
        else
            m.video.control = "pause"
        end if
        return true
    end if
    return false
end function
