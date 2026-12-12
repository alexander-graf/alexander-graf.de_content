// Quittung, Rechnung oder Storno. belege.ts schreibt daten.json, logo.png (und giro.svg)
// daneben und ruft typst mit --font-path vorlage/schriften auf. Alle Texte kommen fertig
// formatiert aus daten.json, deshalb kann nichts aus Kundenangaben als typst-Code wirken.
// Aussehen wie die Rechnungsvorlage des Desktop-CRM (Logo, DIN 5008 Form B, Tabelle).
#let d = json("daten.json")
#let a = d.absender

#let akzent = rgb("#164e93")   // dunkelstes Blau aus dem Logo
#let toenung = rgb("#eaf1f8")
#let linie = rgb("#d3dce6")
#let tinte = rgb("#222222")
#let leise = rgb("#5a5a5a")

#set document(title: if d.nummer == "" { d.titel } else { d.titel + " " + d.nummer }, author: a.name)
#set page(
  paper: "a4",
  margin: (left: 2cm, right: 2cm, top: 2.2cm, bottom: 3.3cm),
  background: context {
    if counter(page).get().first() == 1 {
      place(top + left, dx: 2cm, dy: 1.1cm, image("logo.png", width: 5cm))

      // Anschriftfeld DIN 5008 Form B (Fensterumschlag DL)
      place(top + left, dx: 2cm, dy: 5cm, block(width: 8.5cm)[
        #text(size: 7.5pt, fill: akzent)[#a.zeile]
        #v(-0.75em)
        #line(length: 100%, stroke: 0.4pt + linie)
        #v(0.35em)
        #text(size: 11pt, fill: tinte)[
          #set par(leading: 0.5em)
          #d.empfaenger.join(linebreak())
        ]
      ])

      // Angaben rechts neben dem Anschriftfeld
      place(top + right, dx: -2cm, dy: 5.55cm, block(width: 6.2cm)[
        #set text(size: 9.5pt, fill: tinte)
        #set align(left)
        #grid(columns: (auto, 1fr), column-gutter: 0.6cm, row-gutter: 0.55em,
          ..d.angaben.enumerate().map(((i, z)) => (
            text(fill: leise, z.at(0)),
            align(right, if i == 0 { strong(z.at(1)) } else { z.at(1) }),
          )).flatten(),
        )
      ])

      // Falz- und Lochmarken
      for y in (10.5cm, 21cm) { place(top + left, dx: 0.5cm, dy: y, line(length: 0.3cm, stroke: 0.3pt + rgb("#999999"))) }
      place(top + left, dx: 0.5cm, dy: 14.85cm, line(length: 0.45cm, stroke: 0.3pt + rgb("#999999")))
    }
  },
  header: context {
    if counter(page).get().first() > 1 {
      set text(size: 8pt, fill: leise)
      grid(columns: (1fr, 1fr), [#d.titel #d.nummer], align(right)[Seite #counter(page).display()])
      v(-0.4em)
      line(length: 100%, stroke: 0.4pt + linie)
    }
  },
  footer: {
    set text(size: 8pt, fill: leise)
    set par(leading: 0.45em)
    line(length: 100%, stroke: 0.4pt + linie)
    v(0.1em)
    grid(columns: (1fr, 1fr, 1fr), column-gutter: 0.8cm,
      ..d.fuss.enumerate().map(((s, spalte)) => spalte.enumerate().map(((i, z)) =>
        if s == 0 and i == 0 { text(fill: tinte, weight: "bold", z) } else { z }
      ).join(linebreak())),
    )
  },
)

#set text(font: ("Ubuntu", "Fira Sans"), size: 11pt, lang: "de", fill: tinte)
#set par(leading: 0.65em)

// Text beginnt unter dem Anschriftfeld
#v(7.6cm)

#text(size: 16pt, weight: "bold", fill: akzent)[#d.ueberschrift]

#v(0.6em)
#d.anrede
#v(0.3em)
#d.einleitung
#v(0.6em)

#{
  let n = d.positionen.len()
  table(
    columns: (1cm, 1fr, 2.5cm, 2.8cm, 2.8cm),
    align: (x, y) => if x == 1 { left + horizon } else if x == 0 { center + horizon } else { right + horizon },
    inset: (x: 6pt, y: 7pt),
    stroke: (x, y) => (bottom: if y == 0 { 0.8pt + akzent } else if y <= n { 0.4pt + linie } else { none }),
    fill: (x, y) => if y == 0 { toenung },
    table.header(..([Pos.], [Bezeichnung], [Anzahl], [Einzelpreis], [Summe])
      .map(h => text(weight: "bold", fill: akzent, size: 10pt, h))),
    ..d.positionen.map(p => (p.pos, p.bez, p.anz, p.einzel, p.sum)).flatten(),
    table.cell(colspan: 4, align: right + horizon, fill: toenung, stroke: (top: 1pt + akzent),
      text(weight: "bold", fill: akzent, d.summe_titel)),
    table.cell(fill: toenung, stroke: (top: 1pt + akzent),
      text(weight: "bold", fill: akzent, size: 12pt, d.gesamt)),
  )
}

#v(0.8em)

#block(breakable: false)[
  #let hinweise = text(size: 9.5pt, fill: leise)[#d.hinweis #d.satz]
  #if d.giro {
    grid(columns: (1fr, 3.2cm), column-gutter: 0.8cm, hinweise,
      [#image("giro.svg", width: 3.2cm) #v(-2mm) #align(center, text(size: 7pt, fill: leise)[GiroCode für die \ Banking-App])])
  } else { hinweise }

  #if d.dank != "" [
    #v(1em)
    #d.dank
  ]

  #v(0.8em)
  Mit freundlichen Grüßen

  #v(0.6em)
  #a.name
]
