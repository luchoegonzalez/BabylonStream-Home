' Controlador de la app: pila de pantallas, pedidos al servidor, carga y diálogos.

sub init()
    m.top.backgroundColor = "0x090908FF"
    m.top.backgroundUri = ""
    m.screens = m.top.findNode("screens")
    m.loading = m.top.findNode("loading")
    m.loadingText = m.top.findNode("loadingText")
    m.top.findNode("spinner").poster.uri = "pkg:/images/spinner.png"

    m.stack = []
    m.reqId = 0
    m.task = invalid
    m.onOk = invalid
    m.onErr = invalid
    m.currentDialog = invalid
    m.lastSearch = ""
    m.lbUser = ""
    m.stale = [] ' pantallas de inicio o de Mi lista que hay que refrescar al volver
    m.progressDirty = false

    ' Mientras se lee la lista externa: reintentos y refresco de la pantalla.
    m.wlTimer = m.top.createChild("Timer")
    m.wlTimer.duration = 3
    m.wlTimer.observeField("fire", "onWatchlistRetry")
    m.refreshTimer = m.top.createChild("Timer")
    m.refreshTimer.duration = 5
    m.refreshTimer.observeField("fire", "onRefreshTimer")

    m.statusTimer = m.top.createChild("Timer")
    m.statusTimer.repeat = true
    m.statusTimer.duration = 2
    m.statusTimer.observeField("fire", "pollStatus")

    m.nextTimer = m.top.createChild("Timer")
    m.nextTimer.duration = 1
    m.nextTimer.repeat = true
    m.nextTimer.observeField("fire", "onNextTick")
    m.global.caps = buildCaps()

    server = regRead("server")
    if server = ""
        askServer("Ingresá la dirección de tu servidor local.")
    else
        connect(server)
    end if
end sub

' ---------------------------------------------------------------- servidor

sub connect(server as string)
    print "[app] conectando con servidor: '"; server; "'"
    m.pendingServer = server
    m.global.deviceToken = ""
    if server = regRead("linkedServer") then m.global.deviceToken = regRead("deviceToken")
    m.global.serverUrl = "http://" + server
    showLoading("Conectando con " + server + "...")
    request("/api/ping", onPingOk, onPingErr)
end sub

sub askPairing(message as string)
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = "Vincular BabylonStream"
    d.message = [message, "En el servidor ejecutá node lib/access.js pair. Ingresá los 8 dígitos."]
    d.buttons = ["Vincular", "Cambiar servidor"]
    openDialog(d, onPairingInput)
end sub

sub onPairingInput(button as integer, text as string)
    if button <> 0
        askServer("Elegí el servidor que querés usar.")
        return
    end if
    digits = CreateObject("roRegex", "^[0-9]{8}$", "")
    if not digits.isMatch(text.Trim())
        askPairing("El código debe tener 8 dígitos.")
        return
    end if
    showLoading("Vinculando dispositivo...")
    request("/api/pair", onPaired, askPairing, text.Trim())
end sub

sub onPaired(data as object)
    m.global.deviceToken = data.token
    regWrite("deviceToken", data.token)
    regWrite("linkedServer", m.pendingServer)
    onPingOk(data)
end sub

sub onPingOk(data as object)
    regWrite("server", m.pendingServer)
    while m.stack.count() > 0
        popScreen()
    end while
    loadHome()
end sub

sub onPingErr(err as string)
    askServer(err)
end sub

sub askServer(message as string)
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = "Servidor BabylonStream"
    d.message = [message, "Ejemplo: 192.168.1.20 (si no ponés puerto, se usa 8095)"]
    d.buttons = ["Conectar", "Cancelar"]
    d.text = regRead("server")
    openDialog(d, onServerDialog)
end sub

sub onServerDialog(button as integer, text as string)
    text = text.Trim().Replace("http://", "")
    if text.Right(1) = "/" then text = text.Left(text.Len() - 1)
    if button = 0 and text <> ""
        if Instr(1, text, ":") = 0 then text = text + ":8095"
        connect(text)
    else if m.stack.count() = 0
        askServer("Hace falta la IP del servidor para usar la app.")
    else
        focusTop()
    end if
end sub

' ---------------------------------------------------------------- inicio y búsqueda

sub loadHome()
    showLoading("Cargando catálogo...")
    request("/api/home", onHome, onHomeErr)
end sub

sub onHome(data as object)
    s = CreateObject("roSGNode", "HomeScreen")
    s.source = "home"
    s.data = data
    if data.letterboxdUser <> invalid then m.lbUser = data.letterboxdUser
    pushScreen(s)
end sub

' Inicio queda en la base. Buscar y Mi lista se reemplazan entre sí.
sub showCatalog(source as string, heading as string, data as object)
    if m.stack.count() > 1 then popScreen()
    s = CreateObject("roSGNode", "HomeScreen")
    s.heading = heading
    s.source = source
    s.data = data
    pushScreen(s)
end sub

sub onHomeErr(err as string)
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = "No se pudo cargar el catálogo"
    d.message = [err]
    d.buttons = ["Reintentar", "Cambiar servidor"]
    openDialog(d, onHomeErrDialog)
end sub

sub onHomeErrDialog(button as integer, text as string)
    if button = 1
        askServer("Cambiar la IP del servidor.")
    else
        loadHome()
    end if
end sub

sub askSearch()
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = "Buscar películas y series"
    d.message = ["Escribí el nombre (en inglés suele encontrar más)."]
    d.buttons = ["Buscar", "Cancelar"]
    d.text = m.lastSearch
    openDialog(d, onSearchDialog)
end sub

sub onSearchDialog(button as integer, text as string)
    text = text.Trim()
    if button = 0 and text <> ""
        m.lastSearch = text
        showLoading("Buscando """ + text + """...")
        request("/api/search?q=" + text.EncodeUriComponent(), onSearch, invalid)
    else
        focusTop()
    end if
end sub

sub onSearch(data as object)
    if data.rows = invalid or data.rows.count() = 0
        showError("No se encontró nada para """ + m.lastSearch + """.")
        return
    end if
    showCatalog("search", m.lastSearch, data)
end sub

' ---------------------------------------------------------------- Mi lista y lista externa

sub loadWatchlist()
    showLoading("Cargando Mi lista...")
    request("/api/watchlist", onWatchlist, invalid)
end sub

sub onWatchlist(data as object)
    if data.rows = invalid or data.rows.count() = 0
        if data.syncing = true
            ' Todavía no hay nada resuelto: esperar un poco y volver a pedir.
            showLoading("Leyendo tu lista externa..." + chr(10) + "La primera vez tarda un rato.")
            m.wlTimer.control = "start"
        else if data.message <> invalid and data.message <> ""
            showMessage("Mi lista", data.message)
        else
            showMessage("Mi lista", "No hay títulos para mostrar.")
        end if
        return
    end if
    showCatalog("watchlist", "Mi lista", data)
    if data.syncing = true then m.refreshTimer.control = "start"
    if data.message <> invalid and data.message <> "" then showMessage("Mi lista", data.message)
end sub

sub onWatchlistRetry()
    if m.loading.visible then request("/api/watchlist", onWatchlist, invalid)
end sub

sub askLetterboxd()
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = "Importar lista"
    d.message = ["Ingresá tu usuario. La lista de películas tiene que ser pública.", "Dejalo vacío para desvincular la cuenta."]
    d.buttons = ["Guardar", "Cancelar"]
    d.text = m.lbUser
    openDialog(d, onLetterboxdDialog)
end sub

sub onLetterboxdDialog(button as integer, text as string)
    if button <> 0
        focusTop()
        return
    end if
    m.lbUser = text.Trim()
    showLoading("Guardando...")
    request("/api/letterboxd?user=" + m.lbUser.EncodeUriComponent(), onLetterboxdSet, invalid)
end sub

sub onLetterboxdSet(data as object)
    markStale()
    if data.user = invalid or data.user = ""
        showMessage("Importar lista", "Se desvinculó la cuenta externa.")
    else
        loadWatchlist()
    end if
end sub

sub toggleList(a as object)
    op = "remove"
    if a.add then op = "add"
    request("/api/watchlist/" + op + "?type=" + a.metaType + "&id=" + a.id, onToggled, invalid)
end sub

sub onToggled(data as object)
    s = m.stack.peek()
    if s <> invalid and s.subtype() = "DetailsScreen" then s.inList = (data.inList = true)
    markStale()
end sub

' Marca para refrescar las pantallas de inicio y de Mi lista que quedaron abajo en la pila.
sub markStale()
    m.stale = []
    for each s in m.stack
        if s.subtype() = "HomeScreen" and (s.source = "home" or s.source = "watchlist") then m.stale.push(s)
    end for
end sub

sub refreshScreen(s as object, progressOnly = false as boolean)
    path = "/api/home"
    if s.source = "watchlist" then path = "/api/watchlist"
    if progressOnly then path = "/api/progress/row"
    t = CreateObject("roSGNode", "ApiTask")
    t.url = m.global.serverUrl + path
    t.observeField("response", "onRefresh")
    t.control = "RUN"
    m.refreshTask = t
    m.refreshTarget = s
end sub

sub onRefresh(msg as object)
    if m.refreshTask = invalid or not msg.getRoSGNode().isSameNode(m.refreshTask) then return
    r = msg.getData()
    s = m.refreshTarget
    m.refreshTask = invalid
    m.refreshTarget = invalid
    if r = invalid or not r.ok or s = invalid or s.getParent() = invalid then return
    if s.source = "home" then m.progressDirty = false
    if r.data.items <> invalid
        s.callFunc("updateContinue", r.data)
        return
    end if
    if s.source = "watchlist" and (r.data.rows = invalid or r.data.rows.count() = 0) then return
    s.data = r.data
    if r.data.letterboxdUser <> invalid then m.lbUser = r.data.letterboxdUser
    if s.source = "watchlist" and r.data.syncing = true then m.refreshTimer.control = "start"
end sub

sub resumeOptions(a as object)
    m.resumeItem = a
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = a.name
    d.message = ["Si lo quitás de Continuar viendo, se conserva el minuto guardado en la ficha."]
    d.buttons = ["Quitar de Continuar viendo", "Buscar", "Cancelar"]
    openDialog(d, onResumeOption)
end sub

sub onResumeOption(button as integer, text as string)
    a = m.resumeItem
    m.resumeItem = invalid
    if button = 0
        showLoading("Actualizando Continuar viendo...")
        request("/api/progress/remove?type=" + a.metaType + "&id=" + a.id, onResumeRemoved, invalid)
    else if button = 1
        askSearch()
    else
        focusTop()
    end if
end sub

sub onResumeRemoved(data as object)
    ' Descartar cualquier refresco anterior que aún incluya el título.
    m.refreshTask = invalid
    m.refreshTarget = invalid
    m.stack.peek().callFunc("updateContinue", data)
    focusTop()
end sub

sub onRefreshTimer()
    s = m.stack.peek()
    if s <> invalid and not m.loading.visible and s.subtype() = "HomeScreen" and s.source = "watchlist" then refreshScreen(s)
end sub

' ---------------------------------------------------------------- acciones de las pantallas

sub onAction(msg as object)
    a = msg.getData()
    if a = invalid or a.type = invalid or m.loading.visible then return

    if a.type = "home"
        if m.stack.count() > 1 then popScreen()
        m.stack.peek().callFunc("goToStart", {})
        if m.refreshTask = invalid then refreshScreen(m.stack.peek(), true)
    else if a.type = "resumeOptions"
        resumeOptions(a)
    else if a.type = "search"
        askSearch()
    else if a.type = "watchlist"
        loadWatchlist()
    else if a.type = "letterboxd"
        askLetterboxd()
    else if a.type = "toggleList"
        toggleList(a)
    else if a.type = "settings"
        askServer("Cambiar la IP del servidor.")
    else if a.type = "open"
        showLoading("Cargando " + a.name + "...")
        request("/api/meta/" + a.metaType + "/" + a.id, onMeta, invalid)
    else if a.type = "season"
        s = CreateObject("roSGNode", "EpisodesScreen")
        s.data = a
        pushScreen(s)
    else if a.type = "streams"
        m.streamCtx = a
        showLoading("Buscando fuentes para " + a.title + "...")
        request("/api/streams/" + a.metaType + "/" + a.id + "?v=1" + m.global.caps, onStreams, invalid)
    else if a.type = "play"
        startPlay(a)
    else if a.type = "jump"
        ctx = m.playCtx
        ctx.start = a.seconds
        popScreen()
        startPlay(ctx)
    else if a.type = "playerError"
        popScreen()
        showError(a.message)
    else if a.type = "finished"
        popScreen()
        showLoading("Buscando el siguiente episodio...")
        request("/api/next/series/" + m.playCtx.id, onNextEpisode, onNextError)
    else if a.type = "close"
        popScreen()
    end if
end sub

sub onNextError(message as string)
    focusTop()
    showError(message)
end sub

sub onNextEpisode(data as object)
    if data.next = invalid
        focusTop()
        return
    end if
    m.upcoming = data.next
    m.secondsLeft = 8
    showLoading("A continuación" + chr(10) + m.upcoming.title + chr(10) + m.upcoming.name + chr(10) + "Reproducción en 8 s")
    m.nextTimer.control = "start"
end sub

sub onNextTick()
    if m.upcoming = invalid then return
    m.secondsLeft = m.secondsLeft - 1
    if m.secondsLeft > 0
        m.loadingText.text = "A continuación" + chr(10) + m.upcoming.title + chr(10) + m.upcoming.name + chr(10) + "Reproducción en " + m.secondsLeft.ToStr() + " s"
        return
    end if
    m.nextTimer.control = "stop"
    m.streamCtx = { metaType: "series", id: m.upcoming.id, title: m.upcoming.title }
    m.upcoming = invalid
    showLoading("Buscando fuentes para " + m.streamCtx.title)
    request("/api/streams/series/" + m.streamCtx.id + "?v=1" + m.global.caps, playNext, onNextError)
end sub

sub playNext(data as object)
    if data.streams = invalid or data.streams.count() = 0
        onNextError("No hay fuentes para el siguiente episodio.")
        return
    end if
    if m.stack.peek().subtype() = "StreamsScreen" then popScreen()
    onStreams(data)
    first = data.streams[0]
    startPlay({ hash: first.hash, idx: first.idx, audio: first.audio, metaType: "series", id: m.streamCtx.id, title: m.streamCtx.title })
end sub

sub onMeta(data as object)
    s = CreateObject("roSGNode", "DetailsScreen")
    s.data = data
    pushScreen(s)
end sub

sub onStreams(data as object)
    if data.streams = invalid or data.streams.count() = 0
        showError("No se encontraron fuentes para " + m.streamCtx.title + ".")
        return
    end if
    s = CreateObject("roSGNode", "StreamsScreen")
    s.data = { title: m.streamCtx.title, metaType: m.streamCtx.metaType, id: m.streamCtx.id, streams: data.streams, recentText: data.recentText }
    pushScreen(s)
end sub

sub startPlay(a as object)
    m.playCtx = a
    showLoading("Conectando con el torrent..." + chr(10) + a.title)
    m.statusTimer.control = "start"
    path = "/api/play?hash=" + a.hash + "&idx=" + a.idx.ToStr() + "&type=" + a.metaType + "&id=" + a.id + m.global.caps
    if a.audio <> invalid then path = path + "&audio=" + a.audio
    if a.start <> invalid then path = path + "&start=" + a.start.ToStr()
    request(path, onPlay, invalid)
end sub

sub onPlay(data as object)
    data.displayTitle = m.playCtx.title
    s = CreateObject("roSGNode", "PlayerScreen")
    s.data = data
    pushScreen(s)
end sub

sub pollStatus()
    if not m.loading.visible or m.playCtx = invalid
        m.statusTimer.control = "stop"
        return
    end if
    t = CreateObject("roSGNode", "ApiTask")
    t.url = m.global.serverUrl + "/api/status?hash=" + m.playCtx.hash
    t.reqId = m.reqId
    t.timeoutMs = 5000
    t.observeField("response", "onStatus")
    t.control = "RUN"
    m.statusTask = t
end sub

sub onStatus(msg as object)
    if msg.getRoSGNode().reqId <> m.reqId then return
    r = msg.getData()
    if not m.loading.visible or r = invalid or not r.ok then return
    d = r.data
    title = "Conectando con el torrent..."
    if d.prepared <> invalid then title = "Preparando reproducción..."
    if d.buffer <> invalid and d.buffer >= 0 then title = "Precargando: " + d.buffer.ToStr() + "%"
    lines = title + chr(10) + m.playCtx.title + chr(10) + chr(10) + speedLine(d)
    m.loadingText.text = lines
end sub

' ---------------------------------------------------------------- pedidos al servidor

sub request(path as string, onOk as dynamic, onErr as dynamic, pairCode = "" as string)
    m.reqId = m.reqId + 1
    m.onOk = onOk
    m.onErr = onErr
    t = CreateObject("roSGNode", "ApiTask")
    t.reqId = m.reqId
    t.pairCode = pairCode
    t.removeProgress = (Instr(1, path, "/api/progress/remove?") = 1)
    t.url = m.global.serverUrl + path
    t.observeField("response", "onResponse")
    t.control = "RUN"
    m.task = t
end sub

sub onResponse(msg as object)
    t = msg.getRoSGNode()
    if t.reqId <> m.reqId then return ' pedido cancelado
    m.task = invalid
    hideLoading()
    resp = msg.getData()
    onOk = m.onOk
    onErr = m.onErr
    m.onOk = invalid
    m.onErr = invalid
    if resp.ok
        onOk(resp.data)
    else if resp.status = 401
        askPairing(resp.error)
    else if onErr <> invalid
        onErr(resp.error)
    else
        showError(resp.error)
    end if
end sub

sub cancelRequest()
    m.nextTimer.control = "stop"
    m.upcoming = invalid
    m.reqId = m.reqId + 1
    if m.task <> invalid then m.task.control = "STOP"
    m.task = invalid
    hideLoading()
    if m.stack.count() = 0
        askServer("Conexión cancelada.")
    else
        focusTop()
    end if
end sub

sub fireAndForget(path as string)
    t = CreateObject("roSGNode", "ApiTask")
    t.url = m.global.serverUrl + path
    t.timeoutMs = 10000
    t.control = "RUN"
    m.bgTask = t
end sub

' ---------------------------------------------------------------- pila de pantallas

sub pushScreen(s as object)
    if m.stack.count() > 0 then m.stack.peek().visible = false
    s.observeField("action", "onAction")
    m.screens.appendChild(s)
    m.stack.push(s)
    focusTop()
end sub

sub popScreen()
    s = m.stack.pop()
    if s = invalid then return
    s.unobserveField("action")
    if s.subtype() = "PlayerScreen" and s.data <> invalid and s.data.hash <> invalid
        s.callFunc("savePosition", {})
        m.progressDirty = true
        fireAndForget("/api/stop?hash=" + s.data.hash + "&token=" + s.data.token.ToStr())
    end if
    s.active = false
    m.screens.removeChild(s)
    focusTop()
    ' Si cambió Mi lista, refrescar la pantalla a la que se volvió.
    top = m.stack.peek()
    if top <> invalid
        for i = 0 to m.stale.count() - 1
            if m.stale[i].isSameNode(top)
                m.stale.delete(i)
                refreshScreen(top)
                return
            end if
        end for
        if m.progressDirty and top.subtype() = "HomeScreen" and top.source = "home" then refreshScreen(top, true)
    end if
end sub

sub focusTop()
    if m.loading.visible
        m.loading.setFocus(true)
        return
    end if
    s = m.stack.peek()
    if s <> invalid
        s.visible = true
        s.callFunc("takeFocus", {})
    end if
end sub

' ---------------------------------------------------------------- carga y diálogos

sub showLoading(text as string)
    m.loadingText.text = text
    m.loading.visible = true
    m.loading.setFocus(true)
end sub

sub hideLoading()
    m.loading.visible = false
    m.statusTimer.control = "stop"
end sub

sub showError(message as string)
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = "Algo salió mal"
    d.message = [message]
    d.buttons = ["OK"]
    openDialog(d, onErrorClosed)
end sub

sub showMessage(title as string, message as string)
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = title
    d.message = [message]
    d.buttons = ["OK"]
    openDialog(d, onErrorClosed)
end sub

sub onErrorClosed(button as integer, text as string)
    focusTop()
end sub

sub openDialog(d as object, handler as dynamic)
    m.currentDialog = d
    m.dialogHandler = handler
    d.observeField("buttonSelected", "onDialogEvent")
    d.observeField("wasClosed", "onDialogEvent")
    m.top.dialog = d
end sub

sub onDialogEvent(msg as object)
    d = msg.getRoSGNode()
    if m.currentDialog = invalid or not d.isSameNode(m.currentDialog) then return
    m.currentDialog = invalid
    button = -1
    if msg.getField() = "buttonSelected" then button = d.buttonSelected
    text = ""
    if d.hasField("text") then text = d.text
    d.close = true
    handler = m.dialogHandler
    m.dialogHandler = invalid
    if handler <> invalid then handler(button, text)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back"
        if m.loading.visible
            cancelRequest()
            return true
        end if
        if m.stack.count() > 1
            popScreen()
            return true
        end if
    end if
    return false
end function
