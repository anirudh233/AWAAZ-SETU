FROM node:20-slim
WORKDIR /app
COPY package.json server.js agent.js agent-lines.js call-lines.js geo.js ./
COPY gazetteer ./gazetteer
COPY public ./public
RUN mkdir -p /app/data && chown -R node:node /app
USER node
ENV PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
