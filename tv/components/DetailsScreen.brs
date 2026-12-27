sub init()
    m.listItem = invalid
    m.list = m.top.findNode("list")
    m.list.observeField("itemSelected", "onSelected")
end sub

function takeFocus(params as dynamic) as boolean
    m.list.setFocus(true)
    return true
end function

sub onData()
    d = m.top.data
    m.top.findNode("background").uri = d.background
    m.top.findNode("poster").uri = d.poster
    m.top.findNode("title").text = d.name
    info = d.info
    if isTrue(d.inLetterboxd) then info = info + "  ·  En tu lista externa"
    m.top.findNode("info").text = info
    m.top.findNode("description").text = d.description

    content = CreateObject("roSGNode", "ContentNode")
    if d.type = "series"
        for each season in d.seasons
            item = content.createChild("ContentNode")
            item.title = season.title + "  (" + season.episodes.count().ToStr() + " episodios)"
        end for
        if d.seasons.count() = 0
            item = content.createChild("ContentNode")
            item.title = "No hay episodios"
        end if
    else
        item = content.createChild("ContentNode")
        item.title = "Ver fuentes para reproducir"
    end if
    ' Último renglón: agregar o quitar de Mi lista.
    m.listItem = content.createChild("ContentNode")
    m.list.content = content
    m.top.inList = isTrue(d.inList)
    onInList()
end sub

sub onInList()
    if m.listItem = invalid then return
    if m.top.inList
        m.listItem.title = "Quitar de Mi lista"
    else
        m.listItem.title = "Agregar a Mi lista"
    end if
end sub

sub onSelected()
    d = m.top.data
    i = m.list.itemSelected
    if i = m.list.content.getChildCount() - 1
        m.top.action = { type: "toggleList", metaType: d.type, id: d.id, add: not m.top.inList }
        return
    end if
    if d.type = "series"
        if i < d.seasons.count()
            m.top.action = { type: "season", name: d.name, season: d.seasons[i] }
        end if
    else
        m.top.action = { type: "streams", metaType: "movie", id: d.id, title: d.name }
    end if
end sub

function isTrue(v as dynamic) as boolean
    t = type(v)
    if t = "Boolean" or t = "roBoolean" then return v
    return false
end function
