FROM denoland/deno:alpine

WORKDIR /app

COPY deno.json ./
COPY deno.lock ./

RUN deno install

COPY ./src ./src

CMD [ "deno", "run", "start" ]
