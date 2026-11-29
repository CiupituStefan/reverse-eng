package app.custos.agent.data.local

import app.custos.agent.domain.QueuePolicy
import app.custos.agent.sync.QueueKind
import app.custos.agent.sync.QueueStore
import app.custos.agent.sync.QueuedItem

class RoomQueueStore(private val dao: QueueDao) : QueueStore {
    override suspend fun enqueue(kind: QueueKind, type: String, payloadJson: String, createdAtMs: Long) {
        val overflow = QueuePolicy.overflowFor(dao.count(), 1)
        if (overflow > 0) dao.deleteOldest(overflow)
        dao.insert(QueueEntity(kind = kind.name, type = type, payload = payloadJson, createdAt = createdAtMs))
    }

    override suspend fun oldest(kind: QueueKind, limit: Int): List<QueuedItem> =
        dao.oldest(kind.name, limit).map { QueuedItem(it.id, QueueKind.valueOf(it.kind), it.type, it.payload, it.createdAt) }

    override suspend fun delete(ids: Collection<Long>) {
        ids.chunked(900).forEach { dao.delete(it) } // SQLite bind-variable limit
    }

    override suspend fun deleteTypes(types: Collection<String>) {
        if (types.isNotEmpty()) dao.deleteTypes(types.toList())
    }

    override suspend fun count(): Int = dao.count()

    override suspend fun clear() = dao.clear()

    override suspend fun enforceBounds(nowMs: Long): Int {
        var evicted = dao.deleteOlderThan(nowMs - QueuePolicy.MAX_AGE_MS)
        val overflow = QueuePolicy.overflowFor(dao.count(), 0)
        if (overflow > 0) evicted += dao.deleteOldest(overflow)
        return evicted
    }
}
