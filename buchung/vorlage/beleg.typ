// Quittung, Rechnung oder Storno. belege.ts schreibt daten.json (und giro.svg)
// daneben und ruft typst auf. Alle Texte kommen fertig formatiert aus daten.json,
// deshalb kann nichts aus Kundenangaben als typst-Code wirken.
#let d = json("daten.json")
#let a = d.absender
#let blau = rgb("#16155c")
#let leise = rgb("#5d5f73")
#let linie = rgb("#c5c7d6")

#set document(title: d.titel + " " + d.nummer, author: a.name)
#set page(paper: "a4", margin: (left: 25mm, right: 20mm, top: 20mm, bottom: 34mm),
  footer: [
    #line(length: 100%, stroke: 0.5pt + linie)
    #set text(size: 7.5pt, fill: leise)
    #grid(columns: (1fr, 1fr, 1fr), gutter: 4mm,
      d.fuss.at(0).join(linebreak()),
      d.fuss.at(1).join(linebreak()),
      d.fuss.at(2).join(linebreak()),
    )
  ])
#set text(font: ("Fira Sans", "Libertinus Serif"), size: 10pt, lang: "de", fill: rgb("#1d1d2b"))
#set par(leading: 0.6em)

// Kopf: Name und die drei Striche aus dem Logo
#grid(columns: (1fr, auto), align: (left + bottom, right + bottom),
  [#text(size: 15pt, weight: "semibold", fill: blau)[#a.name] \ #text(fill: leise)[#a.zusatz]],
  stack(dir: ttb, spacing: 1.6mm, ..range(3).map(_ => rect(width: 14mm, height: 1.3mm, fill: blau))),
)
#v(2mm)
#line(length: 100%, stroke: 0.8pt + blau)

// Anschriftfeld (DIN 5008, Fenster) und Angaben rechts
#place(top + left, dy: 27mm, block(width: 85mm)[
  #text(size: 7pt, fill: leise)[#a.zeile]
  #v(1.5mm)
  #text(size: 10.5pt)[#d.empfaenger.join(linebreak())]
])
#place(top + right, dy: 27mm, block(width: 62mm,
  table(columns: (1fr, auto), stroke: none, inset: (x: 0mm, y: 1.3mm), column-gutter: 4mm, align: (left, right),
    ..d.angaben.map(z => (text(fill: leise)[#z.at(0)], strong(z.at(1)))).flatten(),
  )))
#v(72mm)

#text(size: 18pt, weight: "semibold", fill: blau)[#d.ueberschrift]
#v(4mm)

#table(
  columns: (1fr, auto, 28mm),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + linie) },
  inset: (x: 0mm, y: 2.2mm),
  align: (left, left, right),
  column-gutter: 4mm,
  strong[Leistung], strong[Menge], strong[Betrag],
  ..d.positionen.map(p => (p.text, text(fill: leise)[#p.menge], p.betrag)).flatten(),
)
#line(length: 100%, stroke: 0.6pt + linie)
#grid(columns: (1fr, 28mm), align: (left, right), inset: (y: 2mm),
  strong[Gesamtbetrag], strong(d.gesamt))
#v(6mm)

#if d.giro [
  #grid(columns: (1fr, 36mm), column-gutter: 8mm,
    [#d.satz #parbreak() #d.hinweis],
    [#image("giro.svg", width: 36mm) #v(-2mm) #align(center, text(size: 7pt, fill: leise)[GiroCode für die \ Banking-App])],
  )
] else [
  #d.satz
  #parbreak()
  #d.hinweis
]
