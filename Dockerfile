# ---- Build Stage ----
FROM node:20-alpine AS builder

WORKDIR /app

# Copiar archivos de dependencias
COPY package.json package-lock.json ./

# Instalar dependencias
RUN npm ci

# Copiar código fuente del backend (solo lo necesario)
COPY src/ ./src/
COPY tsconfig.json tsconfig.build.json nest-cli.json ./

# Compilar TypeScript a JavaScript
RUN npm run build

# ---- Production Stage ----
FROM node:20-alpine AS production

WORKDIR /app

# Copiar package.json para install de producción
COPY package.json package-lock.json ./

# Solo dependencias de producción
RUN npm ci --omit=dev

# Copiar el código compilado desde el builder
COPY --from=builder /app/dist ./dist

# Exponer puerto
EXPOSE 3009

# Iniciar la aplicación
CMD ["node", "dist/main"]
