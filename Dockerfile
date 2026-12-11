FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY public ./public
COPY fixtures ./fixtures
RUN npm run build && mkdir -p data
ENV PORT=4173
EXPOSE 4173
CMD ["node", "dist/server.js"]
