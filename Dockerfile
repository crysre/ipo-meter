FROM node:22-alpine

WORKDIR /app

# No dependencies: the app uses only the Node standard library.
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public
COPY data ./data

ENV PORT=3000
ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server.js"]
