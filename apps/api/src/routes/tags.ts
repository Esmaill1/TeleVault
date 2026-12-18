import type { FastifyInstance } from 'fastify';
import { prisma } from '@televault/db';
import { CreateTagSchema } from '@televault/shared';
import { requireAuth } from '../middleware/auth.js';
import { serializeTag } from '../utils/serializers.js';

export async function tagRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/tags', { preHandler: [requireAuth] }, async (req, reply) => {
    const tags = await prisma.tag.findMany({
      where: { userId: req.userId },
      orderBy: { name: 'asc' },
    });
    return reply.send({ tags: tags.map(serializeTag) });
  });

  app.post('/api/tags', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateTagSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid tag payload' });
    }

    const tag = await prisma.tag.upsert({
      where: {
        userId_name: {
          userId: req.userId,
          name: parsed.data.name,
        },
      },
      create: {
        userId: req.userId,
        name: parsed.data.name,
        color: parsed.data.color,
      },
      update: {
        color: parsed.data.color,
      },
    });

    return reply.code(201).send({ tag: serializeTag(tag) });
  });

  app.delete<{ Params: { id: string } }>(
    '/api/tags/:id',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const existing = await prisma.tag.findFirst({
        where: { id: req.params.id, userId: req.userId },
      });
      if (!existing) {
        return reply.code(404).send({ error: 'Tag not found' });
      }
      await prisma.tag.delete({ where: { id: existing.id } });
      return reply.send({ ok: true });
    },
  );
}
