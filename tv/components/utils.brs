function regRead(key as string) as string
    sec = CreateObject("roRegistrySection", "babylonstream")
    if sec.Exists(key) then return sec.Read(key)
    return ""
end function

sub regWrite(key as string, value as string)
    sec = CreateObject("roRegistrySection", "babylonstream")
    sec.Write(key, value)
    sec.Flush()
end sub

' Le cuenta al servidor qué formatos puede decodificar este dispositivo, así decide si hace falta convertir.
function buildCaps() as string
    di = CreateObject("roDeviceInfo")
    caps = ""
    if canVideo(di, { Codec: "hevc", Profile: "main" }) then caps = caps + "&hevc=1"
    if canVideo(di, { Codec: "hevc", Profile: "main 10" }) then caps = caps + "&hevc10=1"
    if canVideo(di, { Codec: "vp9" }) then caps = caps + "&vp9=1"
    if canAudio(di, { Codec: "ac3" }) then caps = caps + "&ac3=1"
    if canAudio(di, { Codec: "eac3" }) then caps = caps + "&eac3=1"
    if Instr(1, di.GetVideoMode(), "2160") > 0 then caps = caps + "&uhd=1"
    return caps
end function

function canVideo(di as object, fmt as object) as boolean
    r = di.CanDecodeVideo(fmt)
    return r <> invalid and r.result = true
end function

function canAudio(di as object, fmt as object) as boolean
    r = di.CanDecodeAudio(fmt)
    return r <> invalid and r.result = true
end function

' "Peers: 12   Velocidad: 850 KB/s (necesita 600 KB/s)" y un aviso si no alcanza.
function speedLine(d as object, position = -1 as integer) as string
    seconds = 0
    line = "Pares  " + d.peers.ToStr() + "     Descarga  " + formatSpeed(d.speed)
    if d.need <> invalid and d.need > 0
        line = line + "     Video  " + formatSpeed(d.need)
    end if
    if d.prepared <> invalid
        seconds = d.prepared
        if position >= 0 then seconds = d.readyUntil - position
        if seconds < 0 then seconds = 0
        kind = "Reempaquetado"
        if d.mode = "video" then kind = "Conversión de video"
        if d.mode = "audio" then kind = "Conversión a estéreo"
        line = line + chr(10) + kind
        if d.complete = true
            line = line + "    ·    Video listo"
        else
            if d.rate <> invalid then line = line + "    ·    " + d.rate.ToStr() + "x"
            line = line + "    ·    " + seconds.ToStr() + " s listos"
        end if
    end if
    if d.failed = true
        line = line + chr(10) + "Se detuvo la conversión. Probá otra fuente."
    else if d.waitingForPiece = true
        line = line + chr(10) + "Esperando una pieza del torrent."
    else if d.rate <> invalid and d.rate < 1 and seconds < 30
        line = line + chr(10) + "La preparación va a menos de 1x. Probá una fuente H.264 más liviana."
    else if d.need <> invalid and d.speed < d.need and d.peers > 0 and d.progress < 100
        line = line + chr(10) + "La descarga va lenta. Si se corta, probá otra fuente."
    end if
    return line
end function

function formatSpeed(b as dynamic) as string
    if b = invalid then return "0 KB/s"
    if b >= 1048576 then return (Int(b / 104857.6) / 10).ToStr() + " MB/s"
    return Int(b / 1024).ToStr() + " KB/s"
end function
