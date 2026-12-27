sub init()
    m.frame = m.top.findNode("frame")
    m.poster = m.top.findNode("poster")
    m.placeholder = m.top.findNode("placeholder")
    m.progress = m.top.findNode("progress")
    m.elapsed = m.top.findNode("elapsed")
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.poster.uri = c.HDPosterUrl
    m.placeholder.text = c.title
    m.progress.visible = c.hasField("resumeFraction") and c.resumeFraction > 0
    if m.progress.visible then m.elapsed.width = 204 * c.resumeFraction
    onFocus()
end sub

sub onFocus()
    if m.top.rowListHasFocus and m.top.rowHasFocus and m.top.focusPercent > 0.5
        m.frame.color = "0xFFD262FF"
    else
        m.frame.color = "0x30271AFF"
    end if
end sub
