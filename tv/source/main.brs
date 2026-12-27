sub Main(args as dynamic)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)

    ' Datos compartidos entre pantallas: dirección del servidor y lo que sabe decodificar este dispositivo.
    globalNode = screen.GetGlobalNode()
    globalNode.AddFields({ serverUrl: "", caps: "", deviceToken: "" })

    screen.CreateScene("MainScene")
    screen.Show()

    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent" and msg.IsScreenClosed() then return
    end while
end sub
