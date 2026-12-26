^XA
^CI28

^FX Sender and parcel
^FO40,40^A0N,34,34^FH^FD{{sender.name}}^FS
^FO40,82^A0N,26,26^FH^FD{{sender.street}}^FS
^FO40,114^A0N,26,26^FH^FD{{sender.city}}^FS
^FO572,40^A0N,26,26^FB200,1,0,R^FDPARCEL^FS
^FO512,72^A0N,64,64^FB260,1,0,R^FD{{parcel.number}}/{{parcel.count}}^FS
^FO40,160^GB732,4,4^FS

^FX Recipient
^FO40,190^A0N,26,26^FDSHIP TO^FS
^FO40,230^A0N,48,48^FB732,2,6,L^FH^FD{{recipient.name}}^FS
^FO40,356^A0N,42,42^FB732,2,4,L^FH^FD{{recipient.street}}^FS
^FO40,456^A0N,60,60^FB732,1,0,L^FH^FD{{recipient.city}}^FS
^FO40,526^A0N,36,36^FH^FD{{recipient.country}}^FS
^FO40,590^GB732,4,4^FS

^FX Order, weight and tracking
^FO40,620^A0N,26,26^FDORDER^FS
^FO40,654^A0N,48,48^FD{{order}}^FS
^FO40,734^A0N,26,26^FDWEIGHT^FS
^FO40,768^A0N,48,48^FD{{parcel.weight}} kg^FS
^FO570,614^BQN,2,6^FDMA,{{trackingUrl}}^FS
^FO40,850^GB732,4,4^FS

^FX Serial shipping container code
^FO94,890^BY4^BCN,220,Y,N,N,D^FD(00){{sscc}}^FS
^XZ
