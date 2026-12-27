# Uma única imagem serve tanto para o Monólito Unificado quanto para cada Domínio Escalado!
FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV HOST=0.0.0.0
ENV PORT=3000
ENV ENABLED_MODULES=all

EXPOSE 3000

CMD ["node", "src/main.ts"]
