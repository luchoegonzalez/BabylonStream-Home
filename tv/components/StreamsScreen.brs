sub init()
    m.list = m.top.findNode("list")
    m.file = m.top.findNode("file")
    m.sortLabel = m.top.findNode("sort")
    m.list.observeField("itemSelected", "onSelected")
    m.list.observeField("itemFocused", "onFocused")
    m.sortModes = ["Recomendado", "Más seeds", "Más liviano", "Mejor calidad"]
    m.sortMode = 0
    m.streams = []
    ' Grupos por tipo de audio (el servidor lo deduce del nombre del archivo).
    m.groups = [
        { kind: "stereo", title: "ESTÉREO    ·    Reproducción preferida", hint: "El servidor verifica el formato de audio antes de reproducir." },
        { kind: "surround", title: "MULTICANAL    ·    Conversión a estéreo", hint: "La notebook convierte el audio incompatible a AAC estéreo." },
        { kind: "other", title: "AUDIO SIN IDENTIFICAR    ·    Conversión a estéreo", hint: "La notebook convierte el audio sin identificar a AAC estéreo." }
    ]
    ' Cada fila de la lista: un grupo (encabezado) o una fuente.
    m.rows = []
end sub

function takeFocus(params as dynamic) as boolean
    m.list.setFocus(true)
    return true
end function

sub onData()
    d = m.top.data
    m.top.findNode("heading").text = "Fuentes    /    " + d.title
    m.streams = d.streams
    applySort()
end sub

' Tecla *: cambia el orden dentro de cada grupo.
sub applySort()
    if m.sortMode = 0
        m.streams.SortBy("rank")
    else if m.sortMode = 1
        m.streams.SortBy("seeds", "r")
    else if m.sortMode = 2
        m.streams.SortBy("mb")
    else
        m.streams.SortBy("qualityRank", "r")
    end if

    content = CreateObject("roSGNode", "ContentNode")
    m.rows = []
    firstStream = -1
    for each g in m.groups
        members = []
        for each s in m.streams
            kind = s.audio
            if kind = invalid or kind = "" then kind = "other"
            if kind = g.kind then members.push(s)
        end for
        if members.count() > 0
            item = content.createChild("ContentNode")
            item.title = g.title
            m.rows.push({ header: true, group: g })
            for each s in members
                item = content.createChild("ContentNode")
                item.title = "      " + s.label
                if m.sortMode = 0 and s.rank = 0
                    firstStream = m.rows.count()
                    item.title = "      Recomendada    ·    " + s.label
                end if
                if firstStream < 0 then firstStream = m.rows.count()
                m.rows.push({ header: false, stream: s })
            end for
        end if
    end for
    m.list.content = content
    if firstStream < 0 then firstStream = 0
    m.list.jumpToItem = firstStream

    text = "Orden: " + m.sortModes[m.sortMode] + "  (tecla * para cambiar)"
    recent = m.top.data.recentText
    if recent <> invalid and recent <> "" then text = text + "      Tu velocidad reciente: " + recent
    m.sortLabel.text = text
    onFocused()
end sub

sub onFocused()
    r = m.rows[m.list.itemFocused]
    if r = invalid then return
    if r.header
        m.file.text = r.group.hint
    else
        m.file.text = r.stream.file
    end if
end sub

sub onSelected()
    d = m.top.data
    r = m.rows[m.list.itemSelected]
    if r = invalid or r.header then return
    s = r.stream
    m.top.action = { type: "play", hash: s.hash, audio: s.audio, idx: s.idx, metaType: d.metaType, id: d.id, title: d.title }
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "options"
        m.sortMode = (m.sortMode + 1) mod m.sortModes.count()
        applySort()
        return true
    end if
    return false
end function
