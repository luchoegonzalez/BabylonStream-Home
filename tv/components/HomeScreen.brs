sub init()
    m.rows = m.top.findNode("rows")
    m.rows.observeField("rowItemSelected", "onSelected")
    m.rows.observeField("rowItemFocused", "showSelection")
    m.menu = m.top.findNode("menu")
    m.shortcut = m.top.findNode("shortcut")
    m.footer = m.top.findNode("selection")
    m.menuIndex = 0
    m.menuActive = false
    m.commands = ["home", "search", "watchlist", "letterboxd", "settings"]
    captions = ["Inicio", "Buscar", "Mi lista", "Importar", "Servidor"]
    for i = 0 to m.commands.count() - 1
        button = m.menu.createChild("Group")
        button.translation = [i * 232, 0]
        bg = button.createChild("Rectangle")
        bg.width = 216
        bg.height = 62
        label = button.createChild("Label")
        label.width = 216
        label.height = 62
        label.font = m.footer.font
        label.horizAlign = "center"
        label.vertAlign = "center"
        label.text = captions[i]
    end for
end sub

function takeFocus(params as dynamic) as boolean
    ' El menú y la grilla son hermanos. Sólo uno de ellos recibe las flechas.
    if m.menuActive
        m.menu.setFocus(true)
    else
        m.rows.setFocus(true)
    end if
    paintMenu()
    showSelection()
    return true
end function

function goToStart(params as dynamic) as boolean
    m.menuIndex = 0
    m.menuActive = (m.rows.content.getChildCount() = 0)
    if not m.menuActive then m.rows.jumpToRowItem = [0, 0]
    return takeFocus({})
end function

function updateContinue(params as object) as boolean
    data = m.top.data
    if data.rows.count() > 0 and data.rows[0].title = "Continuar viendo" then data.rows.shift()
    if params.items.count() > 0 then data.rows.unshift({ title: "Continuar viendo", items: params.items })
    m.top.data = data
    return true
end function

sub onData()
    data = m.top.data
    root = CreateObject("roSGNode", "ContentNode")
    prev = invalid
    hadFocus = m.top.isInFocusChain()
    if m.rows.content <> invalid
        prev = m.rows.rowItemFocused
    else
        if m.top.source = "search" then m.menuIndex = 1
        if m.top.source = "watchlist" then m.menuIndex = 2
    end if

    if data <> invalid and data.rows <> invalid
        for each r in data.rows
            if r.items.count() > 0
                row = root.createChild("ContentNode")
                row.title = r.title
                if m.top.source = "search" then row.title = r.title + "    /    " + m.top.heading
                for each it in r.items
                    c = row.createChild("ContentNode")
                    c.addFields({ metaId: it.id, metaType: it.type })
                    if it.videoId <> invalid
                        fraction = 0.0
                        if it.duration <> invalid and it.duration > 0 then fraction = it.position / it.duration
                        if fraction > 1 then fraction = 1.0
                        c.addFields({ resumeId: it.videoId, resumeFraction: fraction })
                    end if
                    c.title = it.name
                    c.HDPosterUrl = it.poster
                    c.ShortDescriptionLine1 = it.year
                end for
            end if
        end for
    end if

    m.rows.content = root
    if prev <> invalid and prev.count() >= 2 and root.getChildCount() > 0
        r = prev[0]
        if r >= root.getChildCount() then r = root.getChildCount() - 1
        if r < 0 then r = 0
        i = prev[1]
        n = root.getChild(r).getChildCount()
        if i >= n then i = n - 1
        if i < 0 then i = 0
        m.rows.jumpToRowItem = [r, i]
    end if
    if root.getChildCount() = 0 then m.menuActive = true
    if hadFocus then takeFocus({})
end sub

sub paintMenu()
    m.rows.drawFocusFeedback = not m.menuActive
    m.rows.opacity = 1.0
    if m.menuActive then m.rows.opacity = 0.58
    for i = 0 to m.commands.count() - 1
        group = m.menu.getChild(i)
        bg = group.getChild(0)
        caption = group.getChild(1)
        if m.menuActive and i = m.menuIndex
            bg.color = "0xFFD262FF"
            caption.color = "0x140F07FF"
        else if m.commands[i] = m.top.source
            bg.color = "0x3C301AFF"
            caption.color = "0xFFD262FF"
        else
            bg.color = "0x201B13FF"
            caption.color = "0xF5DEAEFF"
        end if
    end for
end sub

function rowItem(sel as dynamic) as dynamic
    if sel = invalid or m.rows.content = invalid then return invalid
    if sel.count() < 2 or sel[0] < 0 or sel[1] < 0 then return invalid
    row = m.rows.content.getChild(sel[0])
    if row = invalid then return invalid
    return row.getChild(sel[1])
end function

sub showSelection()
    m.footer.text = ""
    m.shortcut.text = "*   Buscar"
    if m.menuActive
        m.footer.text = "Izquierda y derecha para elegir    ·    OK para abrir    ·    Abajo para volver"
        return
    end if
    item = rowItem(m.rows.rowItemFocused)
    if item = invalid then return
    if item.hasField("resumeId") then m.shortcut.text = "*   Opciones"
    text = item.title
    if item.ShortDescriptionLine1 <> "" then text = text + "    ·    " + item.ShortDescriptionLine1
    m.footer.text = text
end sub

sub onSelected()
    if m.menuActive then return
    item = rowItem(m.rows.rowItemSelected)
    if item = invalid then return
    if item.hasField("resumeId")
        m.top.action = { type: "streams", metaType: item.metaType, id: item.resumeId, title: item.title + " " + item.ShortDescriptionLine1 }
    else
        m.top.action = { type: "open", id: item.metaId, metaType: item.metaType, name: item.title }
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "options"
        item = rowItem(m.rows.rowItemFocused)
        if not m.menuActive and item <> invalid and item.hasField("resumeId")
            m.top.action = { type: "resumeOptions", id: item.metaId, metaType: item.metaType, name: item.title }
        else
            m.top.action = { type: "search" }
        end if
        return true
    end if
    if not m.menuActive
        if key <> "up" then return false
        m.menuActive = true
        return takeFocus({})
    end if

    n = m.commands.count()
    if key = "left"
        m.menuIndex = (m.menuIndex + n - 1) mod n
    else if key = "right"
        m.menuIndex = (m.menuIndex + 1) mod n
    else if key = "OK"
        m.top.action = { type: m.commands[m.menuIndex] }
    else if key = "down" or key = "back"
        if m.rows.content.getChildCount() = 0 then return key = "down"
        m.menuActive = false
        return takeFocus({})
    else
        return key = "up"
    end if
    paintMenu()
    return true
end function
