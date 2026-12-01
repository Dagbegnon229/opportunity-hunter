FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev && npx playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*
COPY server.js traps.js llm.js ./
ENV NODE_ENV=production
CMD ["node", "server.js"]
