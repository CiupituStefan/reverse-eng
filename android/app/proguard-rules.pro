# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers @kotlinx.serialization.Serializable class app.custos.agent.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
