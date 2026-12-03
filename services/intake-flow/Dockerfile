FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml .
RUN --mount=type=cache,target=/root/.m2 mvn -B -q dependency:copy-dependencies
COPY src src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q compile

FROM eclipse-temurin:17-jre
WORKDIR /app
COPY --from=build /build/target/classes classes
COPY --from=build /build/target/dependency lib
USER 10001
ENTRYPOINT ["java","-Dorg.slf4j.simpleLogger.defaultLogLevel=warn","-cp","classes:lib/*","lexdesk.IntakeService"]
