# Build and run the auction app in a container (Google Cloud Run, or any Docker host).
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY Crick_Sha_bidding_App.csproj ./
RUN dotnet restore Crick_Sha_bidding_App.csproj
COPY . .
RUN dotnet publish Crick_Sha_bidding_App.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS final
WORKDIR /app
COPY --from=build /app/publish .
ENV ASPNETCORE_ENVIRONMENT=Production
# Cloud Run sends traffic to port 8080.
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Crick_Sha_bidding_App.dll"]
