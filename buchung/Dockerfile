# Terminbuchung (/buchung-api). Node 24 führt TypeScript direkt aus, SQLite ist eingebaut.
# buchung.json kommt aus src/content/ (zweiter Build-Kontext "inhalt" in docker-compose.yml).
FROM node:24-alpine
ENV NODE_ENV=production TZ=Europe/Berlin
# typst für die Belege (PDF), siehe vorlage/beleg.typ; Schrift Ubuntu liegt in vorlage/schriften, Fira als Ersatz
RUN apk add --no-cache tzdata typst font-fira-otf
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY vorlage ./vorlage
COPY --from=inhalt buchung.json ./buchung.json
RUN mkdir /daten && chown node:node /daten
USER node
ENV BUCHUNG_JSON=/app/buchung.json DATENBANK=/daten/buchung.sqlite PORT=8788
EXPOSE 8788
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8788/gesund || exit 1
CMD ["node", "src/server.ts"]
