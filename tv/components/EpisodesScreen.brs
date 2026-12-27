sub init()
    m.list = m.top.findNode("list")
    m.list.observeField("itemSelected", "onSelected")
end sub

function takeFocus(params as dynamic) as boolean
    m.list.setFocus(true)
    return true
end function

sub onData()
    d = m.top.data
    m.top.findNode("heading").text = d.name + "  -  " + d.season.title
    content = CreateObject("roSGNode", "ContentNode")
    for each ep in d.season.episodes
        item = content.createChild("ContentNode")
        item.title = ep.title
    end for
    m.list.content = content
end sub

sub onSelected()
    d = m.top.data
    ep = d.season.episodes[m.list.itemSelected]
    if ep = invalid then return
    code = "T" + d.season.season.ToStr() + "E" + ep.episode.ToStr()
    m.top.action = { type: "streams", metaType: "series", id: ep.id, title: d.name + " " + code }
end sub
