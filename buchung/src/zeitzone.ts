// Als erstes importieren: Alle Uhrzeiten (Sprechzeiten, Mails) gelten in Berlin,
// egal wie der Container eingestellt ist. new Date(j, m, t, h, min) rechnet dann
// auch an den Tagen der Zeitumstellung richtig.
process.env.TZ = "Europe/Berlin";
