import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { createFrom } from "@zodem/codec";
import { formatValidationIssues, safeValidateWith, type StandardSchemaV1 } from "@zodem/core";
import { zod, proto, codecs } from "@example/shared";

type User = StandardSchemaV1.InferOutput<typeof zod.User>;

// In-memory store. Values are domain types (validated via Standard Schema), not
// protobuf-es messages — proto is a transport concern, not how this service
// thinks about its data.
const users = new Map<string, User>();

const routes = (router: ConnectRouter): void => {
  router.service(proto.UserService, {
    async createUser(req) {
      const requestCodec = codecs.get("acme.user.v1.CreateUserRequest")!;
      const raw = requestCodec.decode(req);
      const parsed = await safeValidateWith(zod.CreateUserRequest, raw);
      if (!parsed.success) {
        throw new ConnectError(formatValidationIssues(parsed.issues), Code.InvalidArgument);
      }

      const user: User = {
        id: randomUUID(),
        createdAt: new Date(),
        ...parsed.data,
      };
      users.set(user.id, user);

      const responseCodec = codecs.get("acme.user.v1.CreateUserResponse")!;
      return createFrom(proto.CreateUserResponseSchema, responseCodec.encode({ user }));
    },

    async getUser(req) {
      const requestCodec = codecs.get("acme.user.v1.GetUserRequest")!;
      const raw = requestCodec.decode(req);
      const parsed = await safeValidateWith(zod.GetUserRequest, raw);
      if (!parsed.success) {
        throw new ConnectError(formatValidationIssues(parsed.issues), Code.InvalidArgument);
      }

      const user = users.get(parsed.data.id);
      if (!user) {
        throw new ConnectError(`no user with id "${parsed.data.id}"`, Code.NotFound);
      }

      const responseCodec = codecs.get("acme.user.v1.GetUserResponse")!;
      return createFrom(proto.GetUserResponseSchema, responseCodec.encode({ user }));
    },
  });
};

const port = Number(process.env.PORT ?? 8787);
// No CORS setup needed: the web app's Vite dev server proxies /acme.user.v1.*
// to this server, so browser requests are same-origin (see web/vite.config.ts).
const server = createServer(connectNodeAdapter({ routes }));

server.listen(port, () => {
  console.log(`acme.user.v1.UserService listening on http://localhost:${port}`);
});