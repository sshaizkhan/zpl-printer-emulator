^XA
^CI28

^FX Sender and product
^FO40,40^A0N,34,34^FH^FD{{sender}}^FS
^FO40,86^GB732,4,4^FS
^FO40,112^A0N,54,54^FB732,2,4,L^FH^FD{{product}}^FS

^FX Contents
^FO40,244^A0N,26,26^FDGTIN^FS
^FO40,274^A0N,38,38^FD{{gtin}}^FS
^FO480,244^A0N,26,26^FDCASES^FS
^FO480,274^A0N,38,38^FD{{cases}}^FS
^FO40,330^A0N,26,26^FDBATCH^FS
^FO40,360^A0N,38,38^FH^FD{{batch}}^FS
^FO480,330^A0N,26,26^FDBEST BEFORE^FS
^FO480,360^A0N,38,38^FD{{bestBefore}}^FS
^FO40,416^A0N,26,26^FDSSCC^FS
^FO40,446^A0N,50,50^FD{{sscc}}^FS
^FO40,510^GB732,4,4^FS

^FX GS1-128: contents, batch and serial shipping container code
^BY3
^FO80,536^BCN,150,N,N,N,D^FD(02){{gtin}}(15){{bestBeforeCode}}(37){{casesCode}}^FS
^FO80,694^A0N,30,30^FD(02){{gtin}}(15){{bestBeforeCode}}(37){{casesCode}}^FS
^FO80,756^BCN,150,N,N,N,D^FH^FD(10){{batch}}^FS
^FO80,914^A0N,30,30^FH^FD(10){{batch}}^FS
^FO80,976^BCN,170,N,N,N,D^FD(00){{sscc}}^FS
^FO80,1154^A0N,30,30^FD(00){{sscc}}^FS
^XZ
