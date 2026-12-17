FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV DATABASE_URL="postgresql://x:x@localhost:5432/x"
RUN npx prisma generate && npm run build && npm prune --omit=dev && npx prisma generate

FROM node:22-alpine
WORKDIR /app
# ffmpeg : conversion des sons en WAV 8 kHz mono pour Asterisk. tzdata : heure de la France.
RUN apk add --no-cache openssl ffmpeg tzdata
ENV TZ=Europe/Paris
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/package.json ./
USER node
EXPOSE 3001
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]
