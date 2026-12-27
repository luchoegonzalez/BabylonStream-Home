sub init()
    m.top.functionName = "doRequest"
end sub

sub doRequest()
    result = { ok: false, data: invalid, error: "" }

    port = CreateObject("roMessagePort")
    ut = CreateObject("roUrlTransfer")
    ut.SetMessagePort(port)
    ut.SetUrl(m.top.url)
    ut.RetainBodyOnError(true)
    ut.EnableEncodings(true)

    if m.top.pairCode <> ""
        ut.AddHeader("X-Babylon-Pair", m.top.pairCode)
        ut.AddHeader("X-Babylon-Client", "tv")
        started = ut.AsyncPostFromString("pair")
    else
        if m.global.deviceToken <> "" and m.top.url.Left(m.global.serverUrl.Len()+1) = m.global.serverUrl + "/"
            ut.AddHeader("Authorization", "Bearer " + m.global.deviceToken)
        end if
        if m.top.removeProgress
            ut.AddHeader("X-Babylon-Action", "remove")
            started = ut.AsyncPostFromString("remove")
        else
            started = ut.AsyncGetToString()
        end if
    end if
    if started
        msg = wait(m.top.timeoutMs, port)
        if type(msg) = "roUrlEvent"
            code = msg.GetResponseCode()
            result.status = code
            body = msg.GetString()
            data = invalid
            if body <> invalid and body <> "" then data = ParseJson(body)
            isObject = (type(data) = "roAssociativeArray")
            if code = 200 and isObject
                result.ok = true
                result.data = data
            else if isObject and data.error <> invalid
                result.error = data.error
            else if code < 0
                result.error = "No se pudo conectar con " + m.top.url + " (" + msg.GetFailureReason() + ", código " + code.ToStr() + ")"
            else
                result.error = "Error del servidor (HTTP " + code.ToStr() + ")"
            end if
        else
            ut.AsyncCancel()
            result.error = "El servidor tardó demasiado en responder"
        end if
    else
        result.error = "No se pudo iniciar la conexión"
    end if

    if not result.ok then print "[api] ERROR "; result.error
    m.top.response = result
end sub
