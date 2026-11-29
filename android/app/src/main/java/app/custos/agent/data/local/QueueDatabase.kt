package app.custos.agent.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase

@Entity(tableName = "queue", indices = [Index("kind", "createdAt"), Index("type")])
data class QueueEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val kind: String,
    val type: String,
    val payload: String,
    val createdAt: Long,
)

@Dao
interface QueueDao {
    @Insert
    suspend fun insert(e: QueueEntity): Long

    @Query("SELECT * FROM queue WHERE kind = :kind ORDER BY createdAt, id LIMIT :limit")
    suspend fun oldest(kind: String, limit: Int): List<QueueEntity>

    @Query("DELETE FROM queue WHERE id IN (:ids)")
    suspend fun delete(ids: List<Long>)

    @Query("DELETE FROM queue WHERE type IN (:types)")
    suspend fun deleteTypes(types: List<String>)

    @Query("SELECT COUNT(*) FROM queue")
    suspend fun count(): Int

    @Query("DELETE FROM queue")
    suspend fun clear()

    @Query("DELETE FROM queue WHERE createdAt < :cutoff")
    suspend fun deleteOlderThan(cutoff: Long): Int

    @Query("DELETE FROM queue WHERE id IN (SELECT id FROM queue ORDER BY createdAt, id LIMIT :n)")
    suspend fun deleteOldest(n: Int): Int
}

@Database(entities = [QueueEntity::class], version = 1, exportSchema = true)
abstract class QueueDatabase : RoomDatabase() {
    abstract fun dao(): QueueDao

    companion object {
        fun create(context: Context): QueueDatabase =
            Room.databaseBuilder(context, QueueDatabase::class.java, "custos-queue.db")
                .fallbackToDestructiveMigration(dropAllTables = true)
                .build()
    }
}
